import test from 'node:test'
import assert from 'node:assert/strict'
import { PointsTracker } from '../../dist/rewards/browser/search/BrowserSearch.js'
import { verifyAutorunTasks } from '../../dist/rewards/AutorunVerification.js'

function createBot(snapshots) {
    const state = { index: 0, balance: snapshots[0].balance }
    return {
        state,
        bot: {
            isMobile: false,
            config: { searchSettings: { runOnZeroPoints: false } },
            userData: { currentPoints: snapshots[0].balance },
            browser: { userAgentManager: { isRealEdge: () => false } },
            signal: { throwIfAborted() {} },
            logger: { info() {}, debug() {}, warn() {}, error() {}, success() {} },
            rewards: {
                getDashboardData: async () => {
                    const snapshot = snapshots[Math.min(state.index++, snapshots.length - 1)]
                    state.balance = snapshot.balance
                    return {
                        dashboard: {
                            userStatus: {
                                availablePoints: snapshot.balance,
                                counters: {
                                    pcSearch: [
                                        {
                                            offerId: 'WW_search_global_NewLevel3',
                                            name: 'WW_NewLevel3_search_PC',
                                            pointProgress: snapshot.progress,
                                            pointProgressMax: 60,
                                            promotionType: 'search'
                                        }
                                    ],
                                    activityAndQuiz: [],
                                    dailyPoint: []
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

async function syncBalance(userData, state) {
    userData.currentPoints = state.balance
}

test('search progress falls back to balance delta when the counter resets mid-run', async () => {
    const snapshots = [
        { balance: 22721, progress: 33 },
        { balance: 22733, progress: 45 },
        { balance: 22745, progress: 0 },
        { balance: 22748, progress: 0 },
        { balance: 22748, progress: 0 }
    ]
    const { bot, state } = createBot(snapshots)
    const tracker = new PointsTracker(bot, false)

    assert.equal(await tracker.prepare(), true)
    assert.equal(tracker.progress(), 'remaining=27')

    for (const expected of [12, 12, 3]) {
        await syncBalance(bot.userData, state)
        assert.equal(await tracker.measure(), expected)
    }
    await syncBalance(bot.userData, state)
    assert.equal(tracker.done(), true)
    assert.equal(tracker.quotaComplete(), true)
    assert.equal(tracker.pointsGained, 27)
    assert.equal(tracker.progress(), 'remaining=0')

    // Final measure after completion must not regress to unknown.
    await syncBalance(bot.userData, state)
    assert.equal(await tracker.measure(), 0)
    assert.equal(tracker.pointsGained, 27)
    assert.equal(tracker.progress(), 'remaining=0')
})

test('normal counter progress still drives completion without balance drift', async () => {
    const snapshots = [
        { balance: 1000, progress: 15 },
        { balance: 1033, progress: 33 },
        { balance: 1060, progress: 60 },
        { balance: 1060, progress: 60 }
    ]
    const { bot, state } = createBot(snapshots)
    const tracker = new PointsTracker(bot, false)

    assert.equal(await tracker.prepare(), true)
    assert.equal(tracker.progress(), 'remaining=45')

    await syncBalance(bot.userData, state)
    assert.equal(await tracker.measure(), 18)
    await syncBalance(bot.userData, state)
    assert.equal(await tracker.measure(), 27)
    assert.equal(tracker.done(), true)
    await syncBalance(bot.userData, state)
    assert.equal(await tracker.measure(), 0)
    assert.equal(tracker.pointsGained, 45)
    assert.equal(tracker.progress(), 'remaining=0')
})

async function runFinalVerification(recordedResults) {
    const previous = process.env.REWARDS_AUTORUN
    process.env.REWARDS_AUTORUN = '1'
    let logged = ''
    const bot = {
        config: { workers: { doDesktopSearch: true } },
        rewards: {
            getDashboardData: async () => ({
                dashboard: {
                    dailySetPromotions: {},
                    morePromotions: [],
                    morePromotionsWithoutPromotionalItems: [],
                    userStatus: {
                        counters: {
                            pcSearch: [{ pointProgress: 0, pointProgressMax: 60 }],
                            activityAndQuiz: [],
                            dailyPoint: []
                        }
                    }
                }
            })
        },
        mode: { data: { isPartialDashboard: () => false } },
        accountState: { results: recordedResults },
        userData: { timezone: 'Asia/Shanghai' },
        utils: { formatDate: () => '2026-12-24' },
        logger: {
            info: (_platform, tag, message) => {
                if (tag === 'AUTORUN-VERIFY') logged = message
            }
        }
    }
    try {
        await verifyAutorunTasks(bot)
    } finally {
        if (previous === undefined) delete process.env.REWARDS_AUTORUN
        else process.env.REWARDS_AUTORUN = previous
    }
    return JSON.parse(logged).workers.doDesktopSearch
}

test('final verification trusts a confirmed search when the live counter resets to zero', async () => {
    const check = await runFinalVerification([
        { activity: 'search', platform: 'desktop', status: 'confirmed', reason: 'quota-complete', pointsGained: 27 }
    ])
    assert.equal(check.status, 'complete')
    assert.match(check.reason, /最终计数器归零/)
})

test('final verification still reports pending when no confirmed search exists', async () => {
    const check = await runFinalVerification([])
    assert.equal(check.status, 'pending')
    assert.match(check.reason, /服务端剩余额度=60/)
})
