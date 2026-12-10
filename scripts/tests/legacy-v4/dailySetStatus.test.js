import assert from 'node:assert/strict'
import test, { before, after } from 'node:test'
import { readFileSync } from 'node:fs'
import { chromium } from 'patchright'
import { checkDailySetPage } from '../../dist/rewards/shared/parsers/DailySetStatus.js'
import BrowserFuncModule from '../../dist/browser/BrowserFunc.js'
import ReactFuncModule from '../../dist/rewards/shared/parsers/RewardsPageParser.js'
import { DailySet } from '../../dist/rewards/shared/activities/DailySet.js'
import { verifyAutorunTasks } from '../../dist/rewards/AutorunVerification.js'

const BrowserFunc = BrowserFuncModule.default, ReactFunc = ReactFuncModule.default
const captured = JSON.parse(readFileSync(new URL('./fixtures/dailyset-inspection.json', import.meta.url), 'utf8')).pages[1]
const date = new Date('2026-10-14T01:00:00Z'), streak = captured.dailyStreaks[0], cards = captured.dailyOffers
const logger = { info: () => {}, debug: () => {}, warn: () => {}, error: () => {} }
let browser
before(async () => { browser = await chromium.launch({ headless: true }) })
after(async () => { await browser?.close() })

test('actual Daily Set page verifies all three current-day cards and their separate 30-point face value', () => {
    const result = checkDailySetPage(captured.dailyStreaks, cards, date)
    assert.equal(result.status, 'complete')
    assert.match(result.reason, /今日=3\/3 项完成/)
    assert.match(result.reason, /所列任务总分=30（不重复计入本次新增积分）/)
})

test('unfinished Daily Set cards remain pending, distinct from search and App streaks', () => {
    const result = checkDailySetPage([{ ...streak, activitiesCompleted: 2, isCurrentDayCompleted: false }], cards.map((card, i) => ({ ...card, isCompleted: i !== 0 })), date)
    assert.equal(result.status, 'pending')
    assert.match(result.reason, /今日=2\/3 项完成；剩余=1 项/)
    assert.equal(checkDailySetPage([{ ...streak, partner: 'bingapp' }], cards, date).status, 'unknown')
})

test('missing, duplicate, stale-date and contradictory cards cannot prove Daily Set completion', () => {
    for (const offers of [[], cards.slice(1), [cards[0], cards[0], cards[2]], cards.map(card => ({ ...card, date: '2026-10-13' })), cards.map(card => ({ ...card, offerId: card.offerId.replace('20261014', '20261013') })), cards.map((card, i) => ({ ...card, isCompleted: i !== 0 }))]) {
        assert.equal(checkDailySetPage([streak], offers, date).status, 'unknown')
    }
    assert.equal(checkDailySetPage([streak, streak], cards, date).status, 'unknown')
    assert.equal(checkDailySetPage([{ ...streak, isCurrentDayCompleted: false }], cards, date).status, 'unknown')
})

test('Daily Set proof uses the Chinese calendar date before 08:00 and does not mistake day-seven bonus for card points', () => {
    assert.equal(checkDailySetPage([streak], cards, new Date('2026-10-13T20:00:00Z')).status, 'complete')
    assert.equal(checkDailySetPage([{ ...streak, currentDay: 6 }], cards, date).status, 'complete')
    assert.equal(checkDailySetPage([streak], cards, new Date('2026-10-14T20:00:00Z')).status, 'unknown')
})

test('fresh browser reader checks the dailyset page and closes its verification page', async () => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
    const [year, month, day] = today.split('-'), stamp = today.replaceAll('-', '')
    const offers = cards.map(card => ({ ...card, offerId: card.offerId.replace('20261014', stamp), date: `${month}/${day}/${year}` }))
    const flight = [streak, ...offers].map(value => JSON.stringify(value)).join('\n')
    const html = '<section id="dailyset">每日任务</section><script>self.__next_f=[];self.__next_f.push([1,' + JSON.stringify(flight) + '])</script>'
    const context = await browser.newContext()
    await context.route('**/*', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }))
    const main = await context.newPage(), bot = { isMobile: true, mainMobilePage: main, logger }
    bot.browser = { react: new ReactFunc(bot) }
    try {
        assert.equal((await new BrowserFunc(bot).getDailySetStatus()).status, 'complete')
        assert.equal(context.pages().length, 1)
        assert.equal(main.url(), 'about:blank')
        assert.equal(main.isClosed(), false)
    } finally { await context.close() }
})

test('Daily Set skips a group already proved complete without claiming additional points', async () => {
    const messages = []
    const bot = { isMobile: true, utils: { getFormattedDate: () => '10/14/2026' }, browser: { func: { isPartialDashboard: () => true, getDailySetStatus: async () => checkDailySetPage([streak], cards, date) } }, logger: { ...logger, info: (_p, _t, message) => messages.push(message) } }
    await new DailySet(bot).run({ dashboard: { dailySetPromotions: {} } })
    assert.ok(messages.some(message => message.includes('今日已完成，跳过重复执行') && message.includes('本次新增=0')))
})

test('missing or partial Daily Set lists do not log all tasks complete', async () => {
    for (const partial of [true, false]) {
        const messages = []
        const collect = (_p, _t, message) => messages.push(message)
        const bot = { isMobile: true, utils: { getFormattedDate: () => '10/14/2026' }, browser: { func: { isPartialDashboard: () => partial, getDailySetStatus: async () => ({ status: 'unknown', reason: 'missing' }) } }, logger: { ...logger, info: collect, warn: collect } }
        await new DailySet(bot).run({ dashboard: { dailySetPromotions: {} } })
        assert.ok(messages.some(message => message.includes('不能确认全部完成')))
        assert.ok(!messages.some(message => /所有.*已完成/.test(message)))
    }
})

test('final web verification resolves Daily Set when a partial API or missing date key cannot prove it', async () => {
    const saved = process.env.REWARDS_AUTORUN; process.env.REWARDS_AUTORUN = '1'
    try {
        let result
        const func = { getDashboardData: async () => ({ dashboard: { dailySetPromotions: {} } }), isPartialDashboard: () => true, getDailySetStatus: async () => checkDailySetPage([streak], cards, date) }
        const bot = { config: { workers: { doDailySet: true } }, utils: { getFormattedDate: () => '10/14/2026' }, browser: { func }, logger: { info: (_p, _t, message) => { result = JSON.parse(message) } } }
        await verifyAutorunTasks(bot)
        assert.equal(result.workers.doDailySet.status, 'complete')
        func.isPartialDashboard = () => false
        await verifyAutorunTasks(bot)
        assert.equal(result.workers.doDailySet.status, 'complete')
        func.getDashboardData = async () => { throw Error('offline') }
        await verifyAutorunTasks(bot)
        assert.equal(result.workers.doDailySet.status, 'complete')
        func.getDailySetStatus = async () => { throw Error('web offline') }
        await verifyAutorunTasks(bot)
        assert.equal(result.workers.doDailySet.status, 'unknown')
    } finally { if (saved === undefined) delete process.env.REWARDS_AUTORUN; else process.env.REWARDS_AUTORUN = saved }
})
