import assert from 'node:assert/strict'
import test, { before, after } from 'node:test'
import { readFileSync } from 'node:fs'
import { chromium } from 'patchright'
import { checkBingAppStreak, checkLegacyAppCheckIn } from '../../dist/rewards/app/BingAppCheckInStatus.js'
import BrowserFuncModule from '../../dist/browser/BrowserFunc.js'
import ReactFuncModule from '../../dist/rewards/shared/parsers/RewardsPageParser.js'
import { verifyAutorunTasks } from '../../dist/rewards/AutorunVerification.js'

const BrowserFunc = BrowserFuncModule.default, ReactFunc = ReactFuncModule.default
const captured = JSON.parse(readFileSync(new URL('./fixtures/bingapp-checkin-inspection.json', import.meta.url), 'utf8'))
const real = captured.website.streaks.find(streak => streak.partner === 'bingapp')
const logger = { info: () => {}, warn: () => {}, debug: () => {}, error: () => {} }
let browser
before(async () => { browser = await chromium.launch({ headless: true }) })
after(async () => { await browser?.close() })

test('actual new Bing App completion is distinct from the legacy uninitialized App timestamp', () => {
    const modern = checkBingAppStreak(captured.website.streaks)
    assert.equal(modern.status, 'complete')
    assert.match(modern.reason, /Bing App 连续签到今日已完成；今日进度=1\/1/)
    const old = checkLegacyAppCheckIn(captured.channels[0].checkIns)
    assert.equal(old.status, 'unknown')
    assert.match(old.reason, /占位日期/)
    assert.doesNotMatch(old.reason, /1-01-01/)
})

test('search and daily-set streaks cannot prove Bing App check-in', () => {
    assert.equal(checkBingAppStreak(captured.website.streaks.filter(streak => streak.partner !== 'bingapp')).status, 'unknown')
    assert.equal(checkBingAppStreak([{ ...real, activitiesCompleted: 0, isCurrentDayCompleted: false }]).status, 'pending')
})

test('disabled, contradictory, duplicate and incomplete Bing App fields are unknown', () => {
    for (const streak of [{ ...real, isEnabled: false }, { ...real, activitiesCompleted: 0 }, { ...real, isCurrentDayCompleted: false }, { ...real, activitiesTotal: 0 }, { ...real, currentDay: 9 }, { ...real, activitiesCompleted: -1 }]) assert.equal(checkBingAppStreak([streak]).status, 'unknown')
    assert.equal(checkBingAppStreak([real, real]).status, 'unknown')
})

test('legacy fallback requires a valid full Chinese calendar date', () => {
    const offer = date => [{ attributes: { type: 'checkin', last_updated: date } }]
    const now = new Date('2026-10-14T01:30:00Z')
    assert.equal(checkLegacyAppCheckIn(offer('2026-10-13T20:00:00Z'), now).status, 'complete')
    assert.equal(checkLegacyAppCheckIn(offer('2025-10-14T01:30:00Z'), now).status, 'pending')
    assert.equal(checkLegacyAppCheckIn(offer('garbled'), now).status, 'unknown')
})

test('fresh authenticated-page reader parses Bing App state and closes only its own page', async () => {
    const context = await browser.newContext()
    const flight = captured.website.streaks.map(streak => JSON.stringify(streak)).join('\n')
    const html = '<section id="streaks">连续打卡任务</section><script>self.__next_f=[];self.__next_f.push([1,' + JSON.stringify(flight) + '])</script>'
    await context.route('**/*', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }))
    const main = await context.newPage()
    const bot = { isMobile: true, mainMobilePage: main, logger }
    bot.browser = { react: new ReactFunc(bot) }
    try {
        const result = await new BrowserFunc(bot).getBingAppCheckInStatus()
        assert.equal(result.status, 'complete')
        assert.equal(context.pages().length, 1)
        assert.equal(main.isClosed(), false)
    } finally { await context.close() }
})

test('web completion supersedes the placeholder timestamp and remains available without App token', async () => {
    const saved = process.env.REWARDS_AUTORUN; process.env.REWARDS_AUTORUN = '1'
    try {
        let result
        const func = {
            getAppDashboardData: async () => ({ code: 0, response: { promotions: captured.channels[0].checkIns } }),
            getBingAppCheckInStatus: async () => checkBingAppStreak(captured.website.streaks)
        }
        const bot = { config: { workers: { doDailyCheckIn: true } }, accessToken: 'test', browser: { func }, logger: { info: (_p, _t, value) => { result = JSON.parse(value) } } }
        await verifyAutorunTasks(bot)
        assert.equal(result.workers.doDailyCheckIn.status, 'complete')
        bot.accessToken = ''
        await verifyAutorunTasks(bot)
        assert.equal(result.workers.doDailyCheckIn.status, 'complete')
        func.getBingAppCheckInStatus = async () => { throw Error('offline') }
        await verifyAutorunTasks(bot)
        assert.equal(result.workers.doDailyCheckIn.status, 'unknown')
    } finally { if (saved === undefined) delete process.env.REWARDS_AUTORUN; else process.env.REWARDS_AUTORUN = saved }
})

test('App earnable-points logs use the new streak day instead of stale legacy progress zero', async () => {
    const bot = {
        accessToken: 'test', userData: { geoLocale: 'CN', langCode: 'zh' }, logger,
        http: { request: async () => ({ data: { response: { promotions: captured.channels[0].checkIns } } }) },
        reactSnapshot: { streaks: [{ ...real, isCurrentDayCompleted: false, activitiesCompleted: 0 }] }
    }
    const func = new BrowserFunc(bot)
    assert.equal((await func.getAppEarnablePoints()).checkIn, 10)
    bot.reactSnapshot.streaks = [real]
    assert.equal((await func.getAppEarnablePoints()).checkIn, 0)
})
