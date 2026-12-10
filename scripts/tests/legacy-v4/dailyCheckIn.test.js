import assert from 'node:assert/strict'
import test from 'node:test'
import { DailyCheckIn } from '../../dist/rewards/app/actions/DailyCheckIn.js'

function fixture(data) {
    const messages = [], requests = []
    const log = level => (_platform, _tag, message) => messages.push({ level, message })
    const bot = {
        accessToken: 'test', isMobile: true, userData: { currentPoints: 100, gainedPoints: 0, geoLocale: 'CN', langCode: 'zh' },
        logger: { info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug') },
        http: { request: async request => { requests.push(request); return { status: 200, data } } }
    }
    return { bot, messages, requests }
}

test('check-in business rejection inside HTTP 200 cannot credit the reported balance', async () => {
    const { bot, messages, requests } = fixture({ code: 7, response: { balance: 999 } })
    await new DailyCheckIn(bot).doDailyCheckIn()
    assert.equal(bot.userData.currentPoints, 100)
    assert.equal(bot.userData.gainedPoints, 0)
    assert.ok(messages.some(m => m.level === 'error' && m.message.includes('code=7')))
    assert.equal(requests[0].retries, 0)
})

test('zero-point check-in does not log completion', async () => {
    const { bot, messages } = fixture({ code: 0, response: { balance: 100 } })
    await new DailyCheckIn(bot).doDailyCheckIn()
    assert.ok(messages.some(m => m.level === 'warn' && m.message.includes('未确认获得积分')))
    assert.ok(!messages.some(m => m.message.includes('每日签到完成')))
    assert.equal(bot.userData.gainedPoints, 0)
})

test('missing or invalid check-in balances are unknown, never fabricated as zero earnings', async () => {
    for (const balance of [undefined, null, -1, NaN, '103']) {
        const { bot, messages } = fixture({ code: 0, response: { balance } })
        await new DailyCheckIn(bot).doDailyCheckIn()
        assert.equal(bot.userData.currentPoints, 100)
        assert.equal(bot.userData.gainedPoints, 0)
        assert.ok(messages.some(m => m.level === 'error' && m.message.includes('缺少有效余额')))
    }
})

test('valid check-in response credits points once while awaiting web completion proof', async () => {
    const { bot, messages } = fixture({ code: 0, response: { balance: 105 } })
    await new DailyCheckIn(bot).doDailyCheckIn()
    assert.equal(bot.userData.currentPoints, 105)
    assert.equal(bot.userData.gainedPoints, 5)
    assert.equal(messages.filter(m => m.level === 'info' && m.message.includes('Bing App 连续签到请求积分已到账')).length, 1)
    assert.ok(!messages.some(m => m.message.includes('每日签到完成')))
    assert.ok(messages.some(m => m.message.includes('完成状态待网页核实')))
})

test('today-completed Bing App web status skips a repeat request without adding earnings', async () => {
    const { bot, requests, messages } = fixture({ code: 0, response: { balance: 999 } })
    bot.browser = { func: { getBingAppCheckInStatus: async () => ({ status: 'complete', reason: '今日1/1' }) } }
    await new DailyCheckIn(bot).doDailyCheckIn()
    assert.equal(requests.length, 0)
    assert.equal(bot.userData.currentPoints, 100)
    assert.equal(bot.userData.gainedPoints, 0)
    assert.ok(messages.some(m => m.message.includes('Bing App 连续签到已完成，跳过重复提交')))
})
