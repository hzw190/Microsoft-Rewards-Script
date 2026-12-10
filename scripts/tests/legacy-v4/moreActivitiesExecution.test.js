import assert from 'node:assert/strict'
import test, { before, after } from 'node:test'
import { readFileSync } from 'node:fs'
import { chromium } from 'patchright'
import BrowserFuncModule from '../../dist/browser/BrowserFunc.js'
import ReactFuncModule from '../../dist/rewards/shared/parsers/RewardsPageParser.js'
import { MorePromotions } from '../../dist/rewards/shared/activities/MorePromotions.js'
import { UrlReward } from '../../dist/rewards/api/actions/ApiUrlReward.js'
import { verifyAutorunTasks } from '../../dist/rewards/AutorunVerification.js'

const BrowserFunc = BrowserFuncModule.default, ReactFunc = ReactFuncModule.default
const fixture = readFileSync(new URL('./fixtures/moreactivities-pending-5.html', import.meta.url), 'utf8')
const offerId = 'ZHstar_Rewards_DailyGlobalOffer_Evergreen_Monday'
const destination = 'https://www.bing.com/spotlight/imagepuzzle?form=ML2BF0&OCID=ML2BF0&PUBL=RewardsDO&PROGRAMNAME=BingDailyOfferIN&CREA=ML2BF0'
let browser
before(async () => { browser = await chromium.launch({ headless: true }) })
after(async () => { await browser?.close() })

async function exercise({ credit = true, complete = true, staleComplete = false, initial = false, acknowledge = true, partial = true, duplicateCompleted = false } = {}, callback) {
    const context = await browser.newContext(), logs = []
    let clicked = 0
    const html = () => {
        const done = clicked > 0 && complete
        const description = fixture.match(/<p class="line-clamp-3 text-fgCtrlNeutralSecondaryRest">([^<]*)/)[1]
        const offer = { offerId, title: '完成此拼图', description, points: 5, destination, hash: 'fixture', isCompleted: done }
        let dom = done ? fixture.replace('font-semibold">0', 'font-semibold">5').replace('aria-valuenow="0"', 'aria-valuenow="100"')
            .replace('>+5<', '>5<').replace('bg-statusInformativeTintBg', 'bg-statusSuccessRewardsBg').replace('</a>', '<span>已完成</span></a>') : fixture
        const offers = [offer]
        if (duplicateCompleted) {
            const completedCard = fixture.match(/<a\b[\s\S]*?<\/a>/)[0]
                .replace(description, '另一项已完成的任务')
                .replace('>+5<', '>5<').replace('bg-statusInformativeTintBg', 'bg-statusSuccessRewardsBg')
                .replace('</a>', '<span>已完成</span></a>')
            dom = dom.replace('<span class="font-semibold">' + (done ? '5' : '0'), '<span class="font-semibold">' + (done ? '10' : '5'))
                .replace('>/5<', '>/10<').replace('aria-valuenow="0"', 'aria-valuenow="50"')
                .replace('<a ', completedCard + '<a ')
            offers.push({ ...offer, description: '另一项已完成的任务', offerId: 'completed-duplicate', isCompleted: true })
        }
        return dom + `<script>self.__next_f=[];self.__next_f.push([1,${JSON.stringify(JSON.stringify(offers))}]);document.querySelectorAll('#moreactivities a')[${duplicateCompleted ? 1 : 0}].addEventListener('click',()=>fetch('/report-fixture',{method:'POST',body:'${offerId}'}));</script>`
    }
    await context.route('**/*', async route => {
        const request = route.request()
        if (request.method() === 'POST' && request.url().endsWith('/report-fixture')) {
            clicked++
            return route.fulfill({ status: 200, body: acknowledge ? '1:true' : '1:false' })
        }
        if (request.resourceType() === 'document') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html() })
        return route.abort()
    })
    const main = await context.newPage()
    const record = level => (_p, tag, message) => logs.push({ level, tag, message })
    const bot = {
        isMobile: true, mainMobilePage: main, mainDesktopPage: main, userData: { currentPoints: 100, gainedPoints: 0 },
        config: { workers: { doMorePromotions: true }, activities: { urlReward: true, searchOnBing: true } },
        logger: Object.fromEntries(['info', 'warn', 'error', 'debug'].map(level => [level, record(level)])),
        utils: { wait: async () => {}, randomDelay: () => 0, serverActionAcknowledged: text => text === '1:true' },
        browser: {}, activities: {}
    }
    bot.browser.react = new ReactFunc(bot)
    bot.browser.func = new BrowserFunc(bot)
    bot.browser.func.isPartialDashboard = () => partial
    bot.browser.func.synchronizeActiveBrowserCookies = async () => {}
    const dashboard = () => ({ dashboard: {
        userStatus: { availablePoints: 100 + (clicked && credit ? 5 : 0) },
        morePromotions: staleComplete ? [{ offerId, complete: true, pointProgressMax: 5, pointProgress: 5 }] : []
    } })
    bot.browser.func.getDashboardData = async () => dashboard()
    bot.activities.doUrlReward = promotion => new UrlReward(bot).doUrlReward(promotion)
    if (initial) clicked = 1
    try {
        await new MorePromotions(bot).run(dashboard())
        await callback({ bot, logs, clicked: () => clicked, context })
    } finally { await context.close() }
}

test('actual browser card absent from flyout is discovered, clicked once, credited and verified for reporting', async () => {
    await exercise({}, async ({ bot, logs, clicked, context }) => {
        assert.equal(clicked(), 1)
        assert.equal(bot.userData.gainedPoints, 5)
        assert.equal(bot.userData.currentPoints, 105)
        assert.ok(logs.some(l => /UrlReward领取成功.*pointsGained=5/.test(l.message)))
        const saved = process.env.REWARDS_AUTORUN
        process.env.REWARDS_AUTORUN = '1'
        try { await verifyAutorunTasks(bot) }
        finally { if (saved === undefined) delete process.env.REWARDS_AUTORUN; else process.env.REWARDS_AUTORUN = saved }
        const proof = JSON.parse(logs.findLast(l => l.tag === 'AUTORUN-VERIFY').message)
        assert.equal(proof.workers.doMorePromotions.status, 'complete')
        assert.match(proof.workers.doMorePromotions.reason, /5\/5 分/)
        assert.equal(context.pages().length, 1)
    })
})

test('stale flyout completion cannot suppress a pending web card', async () => {
    await exercise({ staleComplete: true }, async ({ clicked, logs }) => {
        assert.equal(clicked(), 1)
        assert.ok(logs.some(l => /领取成功/.test(l.message)))
    })
})

test('same title and URL on completed and pending cards clicks only the verified pending card', async () => {
    await exercise({ duplicateCompleted: true }, async ({ clicked, logs, bot }) => {
        assert.equal(clicked(), 1, JSON.stringify(logs))
        assert.equal(bot.userData.gainedPoints, 5)
        assert.ok(logs.some(l => /UrlReward领取成功.*pointsGained=5/.test(l.message)))
        assert.ok(!logs.some(l => /无法唯一定位/.test(l.message)))
    })
})

test('even a nominally full legacy API cannot hide a pending web card', async () => {
    await exercise({ staleComplete: true, partial: false }, async ({ clicked, logs }) => {
        assert.equal(clicked(), 1)
        assert.ok(logs.some(l => /领取成功/.test(l.message)))
    })
})

test('acknowledged submission without completion or credit remains pending', async () => {
    await exercise({ complete: false, credit: false }, async ({ clicked, logs }) => {
        assert.equal(clicked(), 1)
        assert.ok(!logs.some(l => /领取成功/.test(l.message)))
        assert.ok(logs.some(l => /任务仍未确认完成/.test(l.message)))
    })
})

test('unrelated balance increase cannot prove a web task completed', async () => {
    await exercise({ complete: false }, async ({ logs }) => {
        assert.ok(!logs.some(l => /领取成功/.test(l.message)))
    })
})

test('completed web card without credited points preserves the credit warning', async () => {
    await exercise({ credit: false }, async ({ logs }) => {
        assert.ok(logs.some(l => /尚未确认积分到账/.test(l.message)))
        assert.ok(!logs.some(l => /领取成功/.test(l.message)))
    })
})

test('already completed web task skips every click', async () => {
    await exercise({ initial: true }, async ({ clicked, bot }) => {
        assert.equal(clicked(), 1)
        assert.equal(bot.userData.gainedPoints, 0)
    })
})
