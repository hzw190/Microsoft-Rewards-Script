/* global document */
import assert from 'node:assert/strict'
import test, { before, after } from 'node:test'
import { readFileSync } from 'node:fs'
import { chromium } from 'patchright'
import { collectMoreActivitiesDom, checkMoreActivitiesDom, matchMoreActivitiesOffers } from '../../dist/rewards/shared/parsers/MoreActivitiesStatus.js'
import BrowserFuncModule from '../../dist/browser/BrowserFunc.js'
import { verifyAutorunTasks } from '../../dist/rewards/AutorunVerification.js'
import { MorePromotions } from '../../dist/rewards/shared/activities/MorePromotions.js'

const BrowserFunc = BrowserFuncModule.default
const fixture = readFileSync(new URL('./fixtures/moreactivities-complete.html', import.meta.url), 'utf8')
const adsOnly = readFileSync(new URL('./fixtures/moreactivities-ads-only.html', import.meta.url), 'utf8')
const pending5 = readFileSync(new URL('./fixtures/moreactivities-pending-5.html', import.meta.url), 'utf8')
let browser
before(async () => { browser = await chromium.launch({ headless: true }) })
after(async () => { await browser?.close() })

async function withPage(html, callback) {
    const context = await browser.newContext()
    await context.route('**/*', route => route.abort())
    const page = await context.newPage()
    try {
        await page.setContent(html, { waitUntil: 'domcontentloaded' })
        return await callback(page)
    } finally { await context.close() }
}
async function read(page) { return checkMoreActivitiesDom(await page.evaluate(collectMoreActivitiesDom)) }

test('supplied +5 puzzle badge is a pending reward, excluding wallpaper and redeem ads', async () => {
    await withPage(pending5, async page => {
        const dom = await page.evaluate(collectMoreActivitiesDom)
        assert.equal(dom.cards[0].points, 5)
        assert.equal(dom.cards[0].completed, false)
        assert.equal(dom.cards.filter(card => card.points > 0).length, 1)
        assert.equal(checkMoreActivitiesDom(dom).status, 'pending')
        assert.match(checkMoreActivitiesDom(dom).reason, /0\/5 分；1 项/)
        const offer = { offerId: 'puzzle', title: '完成此拼图', destination: dom.cards[0].href, points: 5, isCompleted: false }
        assert.deepEqual(matchMoreActivitiesOffers(dom, [offer]), [offer])
        for (const variants of [[offer, { ...offer, offerId: 'duplicate' }], [{ ...offer, points: 10 }], [{ ...offer, isCompleted: true }], [{ ...offer, destination: 'https://example.com' }], [{ ...offer, isPromotional: true }]]) {
            assert.deepEqual(matchMoreActivitiesOffers(dom, variants), [])
        }
    })
})

test('plus badges accept whitespace but malformed badges never authorize completion', async () => {
    for (const badge of ['+ 5', '5']) await withPage(pending5.replace('>+5<', `>${badge}<`), async page => assert.equal((await read(page)).status, 'pending'))
    for (const badge of ['-5', '5 points', '5.0', '+']) await withPage(pending5.replace('>+5<', `>${badge}<`), async page => assert.equal((await read(page)).status, 'unknown'))
})

test('supplied 0/0 DOM with NaN progress contains three ads and no point tasks', async () => {
    await withPage(adsOnly, async page => {
        const dom = await page.evaluate(collectMoreActivitiesDom)
        assert.equal(dom.cards.length, 3)
        assert.equal(dom.cards.filter(card => card.redeem).length, 2)
        assert.deepEqual(dom.progress, { earned: 0, total: 0, value: null, min: 0, max: 100 })
        assert.ok(dom.cards.every(card => !card.rewardMarker && card.points === null))
        const result = checkMoreActivitiesDom(dom)
        assert.equal(result.status, 'notApplicable')
        assert.match(result.reason, /0\/0 分；仅有 3 项非积分推广/)
    })
})

test('0/0 accepts zero ARIA value and an explicitly loaded empty grid', async () => {
    await withPage(adsOnly.replace('aria-valuenow="NaN"', 'aria-valuenow="0"'), async page => {
        assert.equal((await read(page)).status, 'notApplicable')
        await page.locator('section#moreactivities a').evaluateAll(cards => cards.forEach(card => card.remove()))
        assert.equal((await read(page)).status, 'notApplicable')
    })
})

test('0/0 cannot conceal a point badge, a completed task, hidden cards or malformed progress', async () => {
    const variants = [
        adsOnly.replace('aria-valuenow="NaN"', ''),
        adsOnly.replace('aria-valuemin="0"', ''),
        adsOnly.replace('aria-valuenow="NaN"', 'aria-valuenow="100"'),
        adsOnly.replace('aria-valuenow="NaN"', 'aria-valuenow="broken"'),
        adsOnly.replace('class="grid grid-cols-1', 'class="loading grid-cols-1'),
        adsOnly.replace('<a class=', '<a hidden class='),
        adsOnly.replace('</a>', '<div class="rounded-cornerCircular"><p>10</p></div></a>'),
        adsOnly.replace('</a>', '<span class="bg-statusSuccessRewardsBg">已完成</span></a>')
    ]
    for (const html of variants) await withPage(html, async page => assert.equal((await read(page)).status, 'unknown'))
})

test('NaN is allowed only for explicit zero totals, never positive or absent totals', async () => {
    await withPage(fixture.replace('aria-valuenow="100"', 'aria-valuenow="NaN"'), async page => assert.equal((await read(page)).status, 'unknown'))
    await withPage(adsOnly.replace('<span class="font-semibold">0</span>', '<span class="font-semibold">1</span>'), async page => assert.equal((await read(page)).status, 'unknown'))
})

test('the production web reader returns notApplicable for the supplied ads-only page', async () => {
    const context = await browser.newContext()
    await context.route('**/*', route => route.request().resourceType() === 'document'
        ? route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: adsOnly }) : route.abort())
    const main = await context.newPage(), messages = []
    try {
        const result = await new BrowserFunc({ isMobile: true, mainMobilePage: main, logger: { info: (_p, _tag, message) => messages.push(message) } }).getMoreActivitiesStatus()
        assert.equal(result.status, 'notApplicable')
        assert.match(messages[0], /^notApplicable \| /)
        assert.equal(context.pages().length, 1)
    } finally { await context.close() }
})

test('the reader waits for hydration to remove a stale duplicate section before resolving the current ads-only group', async () => {
    const context = await browser.newContext()
    const html = fixture + adsOnly + '<script>setTimeout(()=>document.querySelector("section#moreactivities").remove(),80)</script>'
    await context.route('**/*', route => route.request().resourceType() === 'document'
        ? route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }) : route.abort())
    const main = await context.newPage()
    try {
        const result = await new BrowserFunc({ isMobile: true, mainMobilePage: main, logger: { info() {} } }).getMoreActivitiesStatus()
        assert.equal(result.status, 'notApplicable')
    } finally { await context.close() }
})

test('ads-only web proof skips stale flyout URL offers and resolves final autorun verification', async () => {
    let submissions = 0, proof
    const status = { status: 'notApplicable', reason: '网页已核实=0/0 分；仅有非积分推广' }
    const stale = { dashboard: { morePromotions: [{ offerId: 'stale', complete: false, pointProgressMax: 10, promotionType: 'urlreward', priority: 1 }] } }
    const bot = { isMobile: true, config: { workers: { doMorePromotions: true } },
        browser: { func: { isPartialDashboard: () => true, getDashboardData: async () => stale, getMoreActivitiesStatus: async () => status, getMoreActivitiesStatusForDevices: async () => status, getMoreActivitiesPage: async () => ({ check: status, offers: [] }) } },
        activities: { doUrlReward: async () => { submissions++ } },
        logger: { info(_p, tag, message) { if (tag === 'AUTORUN-VERIFY') proof = JSON.parse(message) }, warn() {} } }
    await new MorePromotions(bot).run(stale)
    assert.equal(submissions, 0)
    const saved = process.env.REWARDS_AUTORUN
    process.env.REWARDS_AUTORUN = '1'
    try { await verifyAutorunTasks(bot) } finally { if (saved === undefined) delete process.env.REWARDS_AUTORUN; else process.env.REWARDS_AUTORUN = saved }
    assert.equal(proof.workers.doMorePromotions.status, 'notApplicable')
})

test('the supplied real DOM proves 40/40 points and four completed reward cards, excluding two redeem ads', async () => {
    await withPage(fixture, async page => {
        const dom = await page.evaluate(collectMoreActivitiesDom)
        assert.equal(dom.cards.length, 6)
        assert.equal(dom.cards.filter(card => card.redeem).length, 2)
        const result = checkMoreActivitiesDom(dom)
        assert.equal(result.status, 'complete')
        assert.match(result.reason, /40\/40 分，4 项/)
    })
})

test('web verification reads dynamic totals rather than hardcoding 40 points', async () => {
    await withPage(fixture, async page => {
        await page.evaluate(() => {
            const section = document.querySelector('#moreactivities')
            section.querySelector('[role="progressbar"]').parentElement.querySelector('p').textContent = '60/60'
            const cards = section.querySelectorAll('a')
            for (const card of [cards[0], cards[1]]) card.querySelector('.rounded-cornerCircular p').textContent = '25'
        })
        const result = await read(page)
        assert.equal(result.status, 'complete')
        assert.match(result.reason, /60\/60/)
    })
})

test('an unfinished point card remains pending while redeem cards are ignored', async () => {
    await withPage(fixture, async page => {
        await page.evaluate(() => {
            const section = document.querySelector('#moreactivities'), card = section.querySelector('a')
            card.querySelector('.bg-statusSuccessRewardsBg').classList.remove('bg-statusSuccessRewardsBg')
            const label = [...card.querySelectorAll('div')].find(node => node.textContent.trim() === '已完成')
            label.textContent = '立即完成'
            const bar = section.querySelector('[role="progressbar"]')
            bar.setAttribute('aria-valuenow', '62.5')
            bar.parentElement.querySelector('p').textContent = '25/40'
        })
        const result = await read(page)
        assert.equal(result.status, 'pending')
        assert.match(result.reason, /25\/40 分；1 项/)
    })
})

test('full section progress does not conceal a conflicting unfinished card', async () => {
    await withPage(fixture, async page => {
        await page.evaluate(() => document.querySelector('#moreactivities a .bg-statusSuccessRewardsBg').classList.remove('bg-statusSuccessRewardsBg'))
        assert.equal((await read(page)).status, 'unknown')
    })
})

test('missing, duplicate, collapsed, hidden or empty sections cannot imply completion', async () => {
    for (const html of ['', fixture + fixture, fixture.replace('aria-expanded="true"', 'aria-expanded="false"'), fixture.replace('<section ', '<section hidden '), '<section id="moreactivities"></section>']) {
        await withPage(html, async page => assert.equal((await read(page)).status, 'unknown'))
    }
})

test('missing point cards and missing progress metadata are unknown rather than complete', async () => {
    await withPage(fixture, async page => {
        await page.evaluate(() => document.querySelector('#moreactivities a').remove())
        assert.equal((await read(page)).status, 'unknown')
    })
    await withPage(fixture.replace('aria-valuenow="100"', ''), async page => assert.equal((await read(page)).status, 'unknown'))
})

test('live reader navigates a fresh authenticated page and closes only that verification page', async () => {
    const context = await browser.newContext()
    await context.route('**/*', route => route.request().resourceType() === 'document'
        ? route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: fixture }) : route.abort())
    const main = await context.newPage()
    const bot = { isMobile: true, mainMobilePage: main, logger: { info: () => {} } }
    try {
        const result = await new BrowserFunc(bot).getMoreActivitiesStatus()
        assert.equal(result.status, 'complete')
        assert.equal(context.pages().length, 1)
        assert.equal(main.isClosed(), false)
        assert.equal(main.url(), 'about:blank')
    } finally { await context.close() }
})

test('the live reader expands a collapsed disclosure before checking reward cards', async () => {
    const html = fixture.replace('aria-expanded="true"', 'aria-expanded="false"').replace('aria-hidden="false"', 'aria-hidden="true"') +
        '<script>document.querySelector("button").addEventListener("click",function(){this.setAttribute("aria-expanded","true");document.querySelector("[aria-hidden]").setAttribute("aria-hidden","false")})</script>'
    const context = await browser.newContext()
    await context.route('**/*', route => route.request().resourceType() === 'document' ? route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }) : route.abort())
    const main = await context.newPage()
    try {
        const result = await new BrowserFunc({ isMobile: true, mainMobilePage: main, logger: { info: () => {} } }).getMoreActivitiesStatus()
        assert.equal(result.status, 'complete')
        assert.equal(context.pages().length, 1)
    } finally { await context.close() }
})

test('failed navigation closes its own page and closed sessions are rejected', async () => {
    let closed = 0
    const page = { goto: async () => { throw Error('navigation failed') }, close: async () => { closed++ } }
    const func = new BrowserFunc({ isMobile: true, mainMobilePage: { isClosed: () => false, context: () => ({ newPage: async () => page }) } })
    await assert.rejects(func.getMoreActivitiesStatus(), /navigation failed/)
    assert.equal(closed, 1)
    await assert.rejects(new BrowserFunc({ isMobile: true, mainMobilePage: { isClosed: () => true } }).getMoreActivitiesStatus(), /有效浏览器会话/)
})

test('autorun uses live web proof when the API is partial or fails, without accepting missing DOM', async () => {
    const saved = process.env.REWARDS_AUTORUN
    process.env.REWARDS_AUTORUN = '1'
    try {
        let result, calls = 0
        const func = {
            getDashboardData: async () => ({ dashboard: { morePromotions: [] } }), isPartialDashboard: () => true,
            getMoreActivitiesStatusForDevices: async () => { calls++; return { status: 'complete', reason: '网页已核实=40/40 分，4 项积分任务均已完成' } }
        }
        const bot = { config: { workers: { doMorePromotions: true } }, browser: { func }, logger: { info: (_p, _t, message) => { result = JSON.parse(message) } } }
        await verifyAutorunTasks(bot)
        assert.equal(result.workers.doMorePromotions.status, 'complete')
        assert.equal(calls, 1)
        func.getDashboardData = async () => { throw Error('primary unavailable') }
        await verifyAutorunTasks(bot)
        assert.equal(result.workers.doMorePromotions.status, 'complete')
        func.getMoreActivitiesStatusForDevices = async () => { throw Error('no web session') }
        await verifyAutorunTasks(bot)
        assert.equal(result.workers.doMorePromotions.status, 'unknown')
    } finally {
        if (saved === undefined) delete process.env.REWARDS_AUTORUN
        else process.env.REWARDS_AUTORUN = saved
    }
})

test('autorun checks the webpage even when the legacy API claims a full but empty task list', async () => {
    const saved = process.env.REWARDS_AUTORUN
    process.env.REWARDS_AUTORUN = '1'
    let result
    const bot = { config: { workers: { doMorePromotions: true } }, browser: { func: {
        getDashboardData: async () => ({ dashboard: { morePromotions: [] } }), isPartialDashboard: () => false,
        getMoreActivitiesStatusForDevices: async () => ({ status: 'pending', reason: '网页进度=0/5 分；1 项积分任务未完成' })
    } }, logger: { info: (_p, _tag, message) => { result = JSON.parse(message) } } }
    try { await verifyAutorunTasks(bot) }
    finally { if (saved === undefined) delete process.env.REWARDS_AUTORUN; else process.env.REWARDS_AUTORUN = saved }
    assert.equal(result.workers.doMorePromotions.status, 'pending')
})

test('more-promotions skips stale partial pending offers after the webpage proves completion', async () => {
    let calls = 0
    const messages = []
    const bot = {
        isMobile: true,
        browser: { func: { isPartialDashboard: () => true, getMoreActivitiesPage: async () => { calls++; return { check: { status: 'complete', reason: '40/40' }, offers: [] } } } },
        activities: { doUrlReward: async () => { assert.fail('must not submit an already completed group') } },
        logger: { info: (_p, _t, message) => messages.push(message), warn: (_p, _t, message) => messages.push(message) }
    }
    await new MorePromotions(bot).run({ dashboard: { morePromotions: [{ offerId: 'stale', complete: false, pointProgressMax: 10, promotionType: 'urlreward', priority: 1 }] } })
    assert.equal(calls, 1)
    assert.ok(messages.some(message => /今日已完成，跳过重复执行.*本次新增=0/.test(message)))
})

test('more-promotions missing and partial lists never log all-complete when web verification is unavailable', async () => {
    for (const partial of [true, false]) {
        for (const unavailable of [false, true]) {
            const messages = [], collect = (_p, _t, message) => messages.push(message)
            const bot = { isMobile: true, browser: { func: { isPartialDashboard: () => partial, getMoreActivitiesStatus: async () => { if (unavailable) throw Error('offline'); return { status: 'unknown', reason: 'missing' } } } }, logger: { info: collect, warn: collect } }
            await new MorePromotions(bot).run({ dashboard: {} })
            assert.ok(messages.some(message => /不能确认.*全部完成/.test(message)))
            assert.ok(!messages.some(message => /所有.*已完成|今日已完成/.test(message)))
        }
    }
})
