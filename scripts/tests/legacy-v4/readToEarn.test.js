import assert from 'node:assert/strict'
import test from 'node:test'
import { ReadToEarn } from '../../dist/rewards/api/actions/ApiReadToEarn.js'
import { getReadToEarnProgress } from '../../dist/rewards/app/ReadToEarnProgress.js'

function state({ balance = 100, articles = 0, max = 10, id = 'active-reading-offer', complete = false } = {}) {
    return {
        code: 0,
        response: {
            balance,
            promotions: [
                {
                    attributes: {
                        type: 'msnreadearn',
                        offerid: id,
                        complete: String(complete),
                        activityprogress: String(articles),
                        activitymax: String(max),
                        pointprogress: String(articles * 3),
                        pointmax: String(max * 3)
                    }
                }
            ]
        }
    }
}

function fixture(states, response = { status: 200, data: { code: 0, response: {} } }) {
    const calls = { requests: [], reads: 0, waits: [] }
    const messages = []
    const log = level => (_mobile, _tag, text) => messages.push({ level, text })
    const bot = {
        isMobile: true,
        accessToken: 'test-token',
        userData: { currentPoints: 5, gainedPoints: 0, geoLocale: 'CN', langCode: 'zh' },
        config: { searchSettings: { readDelay: { min: '30sec', max: '1min' } } },
        utils: {
            wait: async ms => {
                calls.waits.push(ms)
            },
            randomDelay: () => 30000
        },
        logger: { info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug') },
        browser: {
            func: {
                getAppDashboardData: async () => {
                    const next = states[Math.min(calls.reads++, states.length - 1)]
                    if (next instanceof Error) throw next
                    return next
                }
            }
        },
        http: {
            request: async request => {
                calls.requests.push(request)
                return response
            }
        }
    }
    return { bot, calls, messages }
}

test('completed daily reading quota is skipped without posting an activity', async () => {
    const { bot, calls, messages } = fixture([state({ articles: 10, balance: 130, complete: true })])
    await new ReadToEarn(bot).doReadToEarn()
    assert.equal(calls.requests.length, 0)
    assert.equal(bot.userData.currentPoints, 130)
    assert.equal(bot.userData.gainedPoints, 0)
    assert.ok(messages.some(m => m.text.includes('今日阅读任务已完成') && m.text.includes('earnedToday=30/30')))
})

test('numeric full progress also counts as complete when the complete flag is stale', async () => {
    const { bot, calls } = fixture([state({ articles: 10 })])
    await new ReadToEarn(bot).doReadToEarn()
    assert.equal(calls.requests.length, 0)
})

test('uses the live offer id and remaining quota; missing response balance is reconciled', async () => {
    const { bot, calls, messages } = fixture([state({ articles: 9 }), state({ articles: 10, balance: 103 })])
    await new ReadToEarn(bot).doReadToEarn()
    assert.equal(calls.requests.length, 1)
    assert.equal(JSON.parse(calls.requests[0].data).attributes.offerid, 'active-reading-offer')
    assert.equal(calls.requests[0].retries, 0)
    assert.equal(bot.userData.gainedPoints, 3)
    assert.equal(bot.userData.currentPoints, 103)
    assert.equal(messages.filter(m => /pointsGained=3/.test(m.text)).length, 1)
    assert.ok(messages.some(m => m.text.includes('totalGained=3')))
})

test('waits for delayed progress and balance rather than immediately stopping', async () => {
    const { bot, calls } = fixture([
        state({ articles: 9 }),
        state({ articles: 9 }),
        state({ articles: 10, balance: 103 })
    ])
    await new ReadToEarn(bot).doReadToEarn()
    assert.equal(calls.requests.length, 1)
    assert.equal(calls.reads, 3)
    assert.equal(bot.userData.gainedPoints, 3)
})

test('stops boundedly when HTTP 200 brings no progress or credit', async () => {
    const { bot, calls, messages } = fixture([state()])
    await new ReadToEarn(bot).doReadToEarn()
    assert.equal(calls.requests.length, 1)
    assert.equal(calls.reads, 4)
    assert.equal(bot.userData.gainedPoints, 0)
    assert.ok(messages.some(m => m.level === 'warn' && m.text.includes('尚未确认到账')))
    assert.ok(!messages.some(m => m.text.includes('读文赚积分已完成')))
})

test('business rejection inside HTTP 200 is not success', async () => {
    const { bot, calls, messages } = fixture([state()], { status: 200, data: { code: 7 } })
    await new ReadToEarn(bot).doReadToEarn()
    assert.equal(calls.requests.length, 1)
    assert.equal(bot.userData.gainedPoints, 0)
    assert.ok(messages.some(m => m.text.includes('code=7')))
})

test('absence of a reading offer does not cause a hardcoded activity submission', async () => {
    const { bot, calls } = fixture([{ code: 0, response: { balance: 100, promotions: [] } }])
    await new ReadToEarn(bot).doReadToEarn()
    assert.equal(calls.requests.length, 0)
})

test('invalid state balance cannot be silently converted to zero', () => {
    const missingBalance = state()
    delete missingBalance.response.balance
    assert.throws(() => getReadToEarnProgress(missingBalance), /无效的积分余额/)
    assert.throws(() => getReadToEarnProgress(state({ balance: -1 })), /无效的积分余额/)
})

test('progress from a different offer cannot confirm the submitted offer', async () => {
    const { bot, messages } = fixture([state(), state({ id: 'other-offer', articles: 10, balance: 130 })])
    await new ReadToEarn(bot).doReadToEarn()
    assert.equal(bot.userData.gainedPoints, 0)
    assert.ok(messages.some(m => m.level === 'error' && m.text.includes('无法找到阅读活动')))
})

test('verification failures do not turn into a completed reading task', async () => {
    const { bot, messages } = fixture([state(), new Error('snapshot unavailable')])
    await new ReadToEarn(bot).doReadToEarn()
    assert.equal(bot.userData.gainedPoints, 0)
    assert.ok(messages.some(m => m.text.includes('snapshot unavailable')))
})

test('interleaved reading refreshes its balance baseline and retains its remaining article quota', async () => {
    const { bot, calls, messages } = fixture([
        state({ max: 2 }), state({ max: 2, articles: 1, balance: 103 }),
        state({ max: 2, articles: 1, balance: 108 }), state({ max: 2, articles: 2, balance: 111 })
    ])
    const session = new ReadToEarn(bot).steps(true)
    assert.equal((await session.next()).done, false)
    bot.userData.currentPoints = 108
    bot.userData.gainedPoints += 5 // a search between the two articles
    assert.equal((await session.next()).done, false)
    assert.equal((await session.next()).done, true)
    assert.equal(calls.requests.length, 2)
    assert.equal(calls.reads, 4)
    assert.equal(bot.userData.gainedPoints, 11)
    assert.ok(messages.some(m => m.text.includes('articlesRead=2') && m.text.includes('totalGained=6')))
})

test('late search wallet credit is not counted again as reading earnings', async () => {
    const { bot } = fixture([state({ articles: 9 }), state({ articles: 10, balance: 108 })])
    for await (const _ of new ReadToEarn(bot).steps(true)) { }
    assert.equal(bot.userData.gainedPoints, 3)
    assert.equal(bot.userData.currentPoints, 108)
})

test('interleaved reading exits if the refreshed offer is already complete', async () => {
    const { bot, calls } = fixture([state({ max: 2 }), state({ max: 2, articles: 1, balance: 103 }), state({ max: 2, articles: 2, balance: 106 })])
    for await (const _ of new ReadToEarn(bot).steps(true)) { }
    assert.equal(calls.requests.length, 1)
})

test('interleaved reading retains compatibility with offers exposing only article counters', async () => {
    const initial = state({ articles: 9 }), final = state({ articles: 10, balance: 103 })
    for (const frame of [initial, final]) {
        delete frame.response.promotions[0].attributes.pointprogress
        delete frame.response.promotions[0].attributes.pointmax
    }
    const { bot, calls } = fixture([initial, final])
    for await (const _ of new ReadToEarn(bot).steps(true)) { }
    assert.equal(calls.requests.length, 1)
    assert.equal(bot.userData.gainedPoints, 3)
})
