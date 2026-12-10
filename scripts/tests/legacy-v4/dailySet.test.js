import assert from 'node:assert/strict'
import test from 'node:test'
import { DailySetUrlReward } from '../../dist/rewards/shared/activities/DailySetUrlReward.js'
import { DailySet } from '../../dist/rewards/shared/activities/DailySet.js'
import { UrlReward } from '../../dist/rewards/api/actions/ApiUrlReward.js'

const promotion = {
    offerId: 'Gamification_DailySet_TEST_Child1',
    title: '每日测试活动',
    name: 'daily',
    promotionType: 'urlreward',
    complete: false,
    pointProgress: 0,
    pointProgressMax: 10
}
const dashboard = (balance, complete = false, present = true) => ({
    dashboard: {
        userStatus: { availablePoints: balance },
        dailySetPromotions: { today: present ? [{ ...promotion, complete, pointProgress: complete ? 10 : 0 }] : [] }
    }
})

function fixture({
    states = [dashboard(100), dashboard(110, true)],
    matches = 1,
    clickError,
    acknowledged = true
} = {}) {
    const messages = []
    const calls = { clicks: 0, reads: 0, closed: 0, popupClosed: 0, direct: 0 }
    const popup = {
        close: async () => {
            calls.popupClosed++
        }
    }
    let onPopup
    const locator = {
        first: () => locator,
        waitFor: async () => {},
        getByRole: () => locator,
        filter: () => locator,
        count: async () => matches,
        click: async () => {
            calls.clicks++
            onPopup(popup)
            if (clickError) throw new Error(clickError)
        }
    }
    const page = {
        on: (event, handler) => {
            if (event === 'popup') onPopup = handler
        },
        goto: async () => {},
        locator: () => locator,
        getByText: () => locator,
        waitForLoadState: async () => {},
        content: async () => 'fixture',
        waitForResponse: async () => ({ status: () => 200, text: async () => `1:${acknowledged}` }),
        close: async () => {
            calls.closed++
        }
    }
    const log =
        level =>
        (...args) =>
            messages.push({ level, text: args[2] })
    const bot = {
        isMobile: true,
        mainMobilePage: { isClosed: () => false, context: () => ({ newPage: async () => page }) },
        userData: { currentPoints: 100, gainedPoints: 0 },
        logger: { info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug') },
        utils: {
            wait: async () => {},
            randomDelay: () => 0,
            getFormattedDate: () => 'today',
            serverActionAcknowledged: text => text === '1:true'
        },
        config: { activities: { urlReward: true, searchOnBing: true } },
        activities: {
            doUrlReward: async () => {
                calls.direct++
            }
        },
        browser: {
            react: {
                snapshotPage: () => ({
                    offers: [{ ...promotion, isCompleted: false, isLocked: false, reportable: true, points: 10 }]
                })
            },
            func: {
                isPartialDashboard: () => false,
                getDashboardData: async () => {
                    const state = states[Math.min(calls.reads++, states.length - 1)]
                    if (state instanceof Error) throw state
                    return state
                },
                synchronizeActiveBrowserCookies: async () => true
            }
        }
    }
    return { bot, calls, messages }
}

test('daily runner uses the website card and confirms completion and a real balance increase', async () => {
    const { bot, calls, messages } = fixture()
    await new DailySet(bot).run(dashboard(100))
    assert.equal(calls.direct, 0)
    assert.equal(calls.clicks, 1)
    assert.equal(bot.userData.currentPoints, 110)
    assert.equal(bot.userData.gainedPoints, 10)
    assert.equal(calls.closed, 1)
    assert.equal(calls.popupClosed, 1)
    assert.ok(messages.some(m => m.text.includes('领取成功') && m.text.includes('pointsGained=10')))
    assert.ok(messages.some(m => m.text.includes('未确认完成=0')))
})

test('HTTP 200 and acknowledgement without credit or completion do not count as success', async () => {
    const { bot, messages } = fixture({ states: [dashboard(100)] })
    await new DailySet(bot).run(dashboard(100))
    assert.equal(bot.userData.gainedPoints, 0)
    assert.ok(!messages.some(m => m.text.includes('领取成功')))
    assert.ok(messages.some(m => m.level === 'warn' && m.text.includes('未确认完成=1')))
})

test('waits for delayed credit without repeating the click or double counting', async () => {
    const { bot, calls, messages } = fixture({ states: [dashboard(100), dashboard(100, true), dashboard(110, true)] })
    await new DailySetUrlReward(bot).run(promotion)
    assert.equal(calls.clicks, 1)
    assert.equal(calls.reads, 3)
    assert.equal(bot.userData.gainedPoints, 10)
    assert.equal(messages.filter(m => m.text.includes('pointsGained=10')).length, 1)
})

test('completed task with no balance increase reports credit still unconfirmed', async () => {
    const { bot, messages } = fixture({ states: [dashboard(100), dashboard(100, true)] })
    await new DailySetUrlReward(bot).run(promotion)
    assert.equal(bot.userData.gainedPoints, 0)
    assert.ok(messages.some(m => m.text.includes('尚未确认积分到账')))
    assert.ok(!messages.some(m => m.text.includes('领取成功')))
})

test('an unrelated balance increase is not proof the daily task completed', async () => {
    const { bot, messages } = fixture({ states: [dashboard(100), dashboard(103)] })
    await new DailySetUrlReward(bot).run(promotion)
    assert.ok(!messages.some(m => m.text.includes('领取成功')))
    assert.ok(messages.some(m => m.text.includes('任务仍未确认完成')))
})

test('missing task after submission is not treated as completion', async () => {
    const { bot, messages } = fixture({ states: [dashboard(100), dashboard(100, false, false)] })
    await new DailySetUrlReward(bot).run(promotion)
    assert.ok(messages.some(m => m.text.includes('任务仍未确认完成')))
})

test('already completed tasks are not clicked again', async () => {
    const { bot, calls } = fixture({ states: [dashboard(110, true)] })
    await new DailySetUrlReward(bot).run(promotion)
    assert.equal(calls.clicks, 0)
    assert.equal(bot.userData.gainedPoints, 0)
})

test('ambiguous cards are not clicked', async () => {
    const { bot, calls, messages } = fixture({ matches: 2 })
    await new DailySetUrlReward(bot).run(promotion)
    assert.equal(calls.clicks, 0)
    assert.equal(calls.closed, 1)
    assert.ok(messages.some(m => m.text.includes('无法唯一定位')))
})

test('failed clicks clean up only the activity page and its popup', async () => {
    const { bot, calls, messages } = fixture({ clickError: 'click timeout' })
    await new DailySetUrlReward(bot).run(promotion)
    assert.equal(calls.closed, 1)
    assert.equal(calls.popupClosed, 1)
    assert.ok(messages.some(m => m.text.includes('click timeout')))
})

test('failed verification is reported without inventing a balance', async () => {
    const { bot, messages } = fixture({ states: [dashboard(100), new Error('verification unavailable')] })
    await new DailySetUrlReward(bot).run(promotion)
    assert.equal(bot.userData.currentPoints, 100)
    assert.ok(messages.some(m => m.text.includes('verification unavailable')))
})

function genericFixture(options) {
    const result = fixture(options)
    const read = result.bot.browser.func.getDashboardData
    result.bot.browser.func.getDashboardData = async () => {
        const data = await read()
        return {
            dashboard: {
                userStatus: data.dashboard.userStatus,
                morePromotions: Object.values(data.dashboard.dailySetPromotions).flat()
            }
        }
    }
    return result
}

test('ordinary UrlReward uses the browser and verifies its own promotion', async () => {
    const { bot, calls, messages } = genericFixture()
    await new UrlReward(bot).doUrlReward(promotion)
    assert.equal(calls.clicks, 1)
    assert.equal(bot.userData.gainedPoints, 10)
    assert.ok(messages.some(m => m.text.includes('UrlReward领取成功')))
})

test('ordinary UrlReward cannot declare success from HTTP 200 alone', async () => {
    const { bot, messages } = genericFixture({ states: [dashboard(100)] })
    await new UrlReward(bot).doUrlReward(promotion)
    assert.equal(bot.userData.gainedPoints, 0)
    assert.ok(!messages.some(m => m.text.includes('领取成功')))
})

test('locked UrlReward is never clicked', async () => {
    const { bot, calls } = genericFixture()
    bot.browser.react.snapshotPage = () => ({ offers: [{ ...promotion, isLocked: true, reportable: false }] })
    await new UrlReward(bot).doUrlReward(promotion)
    assert.equal(calls.clicks, 0)
})

test('non-point UrlReward is skipped when configured', async () => {
    const { bot, calls } = genericFixture()
    bot.config.skipNonPointTasks = true
    bot.browser.react.snapshotPage = () => ({ offers: [{ ...promotion, points: 0, reportable: true }] })
    await new UrlReward(bot).doUrlReward(promotion)
    assert.equal(calls.clicks, 0)
})
