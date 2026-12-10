import test from 'node:test'
import assert from 'node:assert/strict'
import { verifyAutorunTasks } from '../../dist/rewards/AutorunVerification.js'

function fixture({ account = null } = {}) {
    const messages = []
    const errors = []
    const bot = {
        config: {
            workers: {
                doDesktopSearch: true,
                doMobileSearch: true,
                doActivateSearchPerk: true,
                doDailySet: false,
                doMorePromotions: false,
                doAppPromotions: false,
                doReadToEarn: false,
                doDailyCheckIn: false,
                doPunchCards: false
            },
            activities: { urlReward: true, searchOnBing: true }
        },
        accessToken: null,
        browser: {
            func: {
                getDashboardData: async () => {
                    errors.push('dashboard')
                    throw new Error('Dashboard data missing from API response')
                },
                getEarnSearchCounters: async () => account
            }
        },
        logger: {
            info: (_isMobile, tag, message) => messages.push({ tag, message }),
            warn() {},
            error() {},
            debug() {}
        },
        utils: { getFormattedDate: () => '11/19/2026' }
    }
    return { bot, messages, errors }
}

async function verify(bot) {
    const previous = process.env.REWARDS_AUTORUN
    process.env.REWARDS_AUTORUN = '1'
    try {
        await verifyAutorunTasks(bot)
    } finally {
        if (previous === undefined) delete process.env.REWARDS_AUTORUN
        else process.env.REWARDS_AUTORUN = previous
    }
}

function proof(messages) {
    const message = messages.filter(item => item.tag === 'AUTORUN-VERIFY').at(-1)
    assert.ok(message, 'expected an AUTORUN-VERIFY log')
    return JSON.parse(message.message).workers
}

test('earn counters verify search completion when the dashboard API fails', async () => {
    const { bot, messages } = fixture({
        account: { desktop: { max: 60, progress: 60 }, mobile: null, boostActivated: false }
    })

    await verify(bot)

    const workers = proof(messages)
    assert.equal(workers.doDesktopSearch.status, 'complete')
    assert.match(workers.doDesktopSearch.reason, /60\/60/)
    assert.equal(workers.doMobileSearch.status, 'notApplicable')
    assert.match(workers.doMobileSearch.reason, /没有移动搜索额度/)
    assert.equal(workers.doActivateSearchPerk.status, 'notApplicable')
})

test('earn counters keep unfinished searches pending and confirm an active boost', async () => {
    const { bot, messages } = fixture({
        account: {
            desktop: { max: 60, progress: 30 },
            mobile: { max: 60, progress: 15 },
            boostActivated: true
        }
    })

    await verify(bot)

    const workers = proof(messages)
    assert.equal(workers.doDesktopSearch.status, 'pending')
    assert.match(workers.doDesktopSearch.reason, /30\/60/)
    assert.equal(workers.doMobileSearch.status, 'pending')
    assert.match(workers.doMobileSearch.reason, /15\/60/)
    assert.equal(workers.doActivateSearchPerk.status, 'complete')
})

test('without either source the search result stays unknown instead of failing the task', async () => {
    const { bot, messages } = fixture({ account: null })

    await verify(bot)

    const workers = proof(messages)
    assert.equal(workers.doDesktopSearch.status, 'unknown')
    assert.equal(workers.doMobileSearch.status, 'unknown')
})

test('malformed dashboard counters are not reported as complete', async () => {
    const messages = []
    const bot = {
        config: { workers: { doDesktopSearch: true }, activities: {} },
        accessToken: null,
        browser: {
            func: {
                getDashboardData: async () => ({
                    dashboard: {
                        userStatus: {
                            availablePoints: 0,
                            counters: { pcSearch: [{ pointProgressMax: 60, pointProgress: 999 }], mobileSearch: [] }
                        },
                        morePromotions: []
                    }
                }),
                isPartialDashboard: () => false,
                getEarnSearchCounters: async () => null
            }
        },
        logger: {
            info: (_isMobile, tag, message) => messages.push({ tag, message }),
            warn() {},
            error() {},
            debug() {}
        },
        utils: { getFormattedDate: () => '11/19/2026' }
    }

    await verify(bot)

    const workers = proof(messages)
    assert.equal(workers.doDesktopSearch.status, 'unknown')
    assert.match(workers.doDesktopSearch.reason, /格式异常/)
})
