import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyAutorunTasks } from '../../dist/rewards/AutorunVerification.js'

test('missing App token is reported separately from dashboard failure, with web check-in still verified', async () => {
    const saved = process.env.REWARDS_AUTORUN
    process.env.REWARDS_AUTORUN = '1'
    let result, dashboardCalls = 0
    const bot = {
        accessToken: '',
        config: { workers: { doReadToEarn: true, doAppPromotions: true, doDailyCheckIn: true } },
        browser: { func: {
            getAppDashboardData: async () => { dashboardCalls++; throw Error('offline') },
            getBingAppCheckInStatus: async () => ({ status: 'pending', reason: '今日0/1' })
        } },
        logger: { info: (_p, _t, message) => { result = JSON.parse(message) } }
    }
    try {
        await verifyAutorunTasks(bot)
        assert.equal(dashboardCalls, 0)
        for (const worker of ['doReadToEarn', 'doAppPromotions']) {
            assert.equal(result.workers[worker].status, 'unknown')
            assert.match(result.workers[worker].reason, /App 访问令牌未取得/)
        }
        assert.equal(result.workers.doDailyCheckIn.status, 'pending')
        bot.accessToken = 'test'
        await verifyAutorunTasks(bot)
        assert.equal(dashboardCalls, 1)
        assert.equal(result.workers.doReadToEarn.reason, '最终 App 仪表板无法读取')
        assert.equal(result.workers.doDailyCheckIn.status, 'pending')
    } finally {
        if (saved === undefined) delete process.env.REWARDS_AUTORUN
        else process.env.REWARDS_AUTORUN = saved
    }
})
