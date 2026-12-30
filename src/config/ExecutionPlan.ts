import type { Config } from './Config'

export function describeExecutionPlan(config: Config) {
    const appTasks = ['doDailyCheckIn', 'doAppPromotions', 'doReadToEarn'] as const
    const appApiWorkers = appTasks.filter(name => config.workers[name])
    const session = 'Retains its browser for rendered Rewards tasks; closes when browser work finishes'

    return {
        version: 2,
        browserRequirements: { desktop: ['rendered Rewards tasks'], mobile: ['rendered Rewards tasks'] },
        desktopProfile: 'msrewards-desktop',
        enabledWorkers: Object.entries(config.workers)
            .filter(([, enabled]) => enabled)
            .map(([worker]) => worker),
        appApiWorkers,
        pointClaims: config.workers.doClaimBonusPoints ? 'api' : 'disabled',
        browserSearchApiReport: config.experimental.browserSearchApiReport
            ? 'once-if-search-streak-incomplete-after-desktop-searches'
            : 'disabled',
        browserTaskOrder: ['flyout', 'earn-remaining', 'search', 'final-claims-and-balance', 'close'],
        globalTimeout: config.globalTimeout,
        desktopSession: `Signs in first. ${session}`,
        mobileSession: `${
            config.searchSettings.parallelSearching
                ? 'Opens alongside desktop searches when needed.'
                : 'Opens after desktop work and browser cleanup when needed.'
        } ${session}`,
        searchQuota: 'Unavailable until authenticated Rewards data is read',
        queryLocale: config.searchSettings.useAccountLocale ? 'account' : 'en-US',
        queryEngines: config.searchSettings.queryEngines,
        changesApply: 'Next run; configuration changes load at startup'
    }
}
