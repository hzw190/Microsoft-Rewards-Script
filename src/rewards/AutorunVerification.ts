import type { BotContext } from '../core/BotContext'
import type { Config } from '../config/Config'
import type { BasePromotion } from './types/RewardsState'
import { getReadToEarnProgress } from './app/ReadToEarnProgress'
import { checkLegacyAppCheckIn } from './app/BingAppCheckInStatus'
import { SearchProgress } from './shared/search/SearchProgress'
import { detectSearchMultiplierPerk } from './shared/SearchMultiplierPerk'
import { DailySearchBonusClient } from './browser/search/DailySearchBonusClient'

type Worker = keyof Config['workers']
export type AutorunCheck = {
    status: 'complete' | 'pending' | 'unknown' | 'notApplicable' | 'deferred'
    reason: string
}

function promotionsCheck(offers: BasePromotion[], bot: BotContext): AutorunCheck {
    const pending = offers.filter(
        offer => !offer.complete && !(offer.pointProgressMax > 0 && offer.pointProgress >= offer.pointProgressMax)
    )
    if (!pending.length)
        return {
            status: offers.length ? 'complete' : 'notApplicable',
            reason: offers.length ? '服务端进度已完成' : '当前没有适用活动'
        }
    const actionable = pending.filter(
        offer =>
            offer.promotionType?.toLowerCase() === 'urlreward' &&
            ((offer.name ?? '').toLowerCase().includes('exploreonbing')
                ? bot.config.activities.searchOnBing
                : bot.config.activities.urlReward)
    )
    return actionable.length
        ? { status: 'pending', reason: `${actionable.length} 项积分活动仍未完成` }
        : { status: 'deferred', reason: '剩余活动类型不受支持或已在配置中禁用' }
}

async function checkDashboard(
    bot: BotContext,
    workers: Config['workers'],
    checks: Partial<Record<Worker, AutorunCheck>>
): Promise<void> {
    let data
    try {
        data = await bot.rewards.getDashboardData()
    } catch {
        for (const key of [
            'doDailySet',
            'doMorePromotions',
            'doDesktopSearch',
            'doMobileSearch',
            'doActivateSearchPerk'
        ] as const) {
            if (!workers[key] || checks[key]) continue
            checks[key] = { status: 'unknown', reason: '最终仪表板读取失败' }
        }
        return
    }

    const partial = bot.mode.data.isPartialDashboard?.() ?? false
    if (workers.doDailySet) {
        const today = bot.utils.formatDate(Date.now(), bot.userData.timezone)
        const offers = data.dashboard.dailySetPromotions?.[today]
        if (!checks.doDailySet) {
            checks.doDailySet =
                partial || !Array.isArray(offers)
                    ? {
                          status: 'unknown',
                          reason: partial
                              ? '备用接口提供部分每日任务列表，待网页核实'
                              : '完整接口未返回今日每日任务列表，待网页核实'
                      }
                    : promotionsCheck(
                          (offers ?? []).filter(offer => offer.pointProgressMax > 0),
                          bot
                      )
        }
    }
    if (workers.doMorePromotions) {
        if (partial || !Array.isArray(data.dashboard.morePromotions)) {
            checks.doMorePromotions = {
                status: 'unknown',
                reason: '部分仪表板无法确认更多推广完整列表'
            }
        } else {
            const offers = [
                ...new Map(
                    [
                        ...data.dashboard.morePromotions,
                        ...(data.dashboard.morePromotionsWithoutPromotionalItems ?? [])
                    ].map(offer => [offer.offerId, offer])
                ).values()
            ].filter(
                offer =>
                    offer.pointProgressMax > 0 &&
                    offer.exclusiveLockedFeatureStatus !== 'locked' &&
                    Boolean(offer.promotionType) &&
                    !(offer.priority < 0 && offer.exclusiveLockedFeatureStatus !== 'unlocked') &&
                    String((offer.attributes as Record<string, unknown>)?.promotional ?? '') !== 'True'
            )
            if (!checks.doMorePromotions) {
                checks.doMorePromotions = offers.length
                    ? promotionsCheck(offers, bot)
                    : { status: 'unknown', reason: '完整接口未返回更多推广活动，待网页核实' }
            }
        }
    }

    const counters = data.dashboard.userStatus?.counters
    const progress = new SearchProgress(bot)
    for (const [key, field] of [
        ['doMobileSearch', 'mobileSearch'],
        ['doDesktopSearch', 'pcSearch']
    ] as const) {
        if (!workers[key] || checks[key]) continue
        if (!counters || !Array.isArray(counters[field])) {
            checks[key] = { status: 'unknown', reason: '搜索额度字段缺失' }
            continue
        }
        const quotas = progress.calculateQuotas(counters)
        const quota =
            key === 'doMobileSearch'
                ? quotas.mobile
                : {
                      available: quotas.desktop.available && quotas.edge.available,
                      max: quotas.desktop.max + quotas.edge.max,
                      earned: quotas.desktop.earned + quotas.edge.earned,
                      remaining: quotas.desktop.remaining + quotas.edge.remaining
                  }
        const platform = key === 'doMobileSearch' ? 'mobile' : 'desktop'
        const recordedComplete = bot.accountState.results.some(
            result =>
                result.activity === 'search' &&
                result.platform === platform &&
                result.status === 'confirmed' &&
                result.reason === 'quota-complete'
        )
        checks[key] = !quota.available
            ? { status: 'unknown', reason: '搜索额度字段格式异常' }
            : quota.max === 0
              ? { status: 'notApplicable', reason: '当前账户没有该搜索额度' }
              : quota.remaining === 0
                ? { status: 'complete', reason: `服务端剩余额度=${quota.remaining}` }
                : quota.earned === 0 && recordedComplete
                  ? {
                        status: 'complete',
                        reason: '本轮已确认搜索额度完成（最终计数器归零，按到账积分判定）'
                    }
                  : { status: 'pending', reason: `服务端剩余额度=${quota.remaining}` }
    }
    if (workers.doActivateSearchPerk && !checks.doActivateSearchPerk && !detectSearchMultiplierPerk(data.dashboard)) {
        checks.doActivateSearchPerk = { status: 'notApplicable', reason: '当前没有可激活的搜索加成' }
    }
}

async function verifyWebChecks(
    bot: BotContext,
    workers: Config['workers'],
    checks: Partial<Record<Worker, AutorunCheck>>
): Promise<void> {
    if (
        workers.doDailySet &&
        checks.doDailySet?.status === 'unknown' &&
        !/运行日志已核实|服务端/.test(checks.doDailySet.reason)
    ) {
        try {
            const web = await bot.mode?.data?.getDailySetStatus?.()
            if (web) checks.doDailySet = web
        } catch {
            checks.doDailySet = {
                status: 'unknown',
                reason: '每日任务（Daily Set）无法核实：完整接口不可用，网页复核也未能完成'
            }
        }
    }
    if (
        workers.doMorePromotions &&
        checks.doMorePromotions?.status === 'unknown' &&
        !/运行日志已核实|网页已核实|服务端/.test(checks.doMorePromotions.reason)
    ) {
        try {
            const web = await bot.mode?.data?.getMoreActivitiesStatusForDevices?.()
            if (web) checks.doMorePromotions = web
        } catch {
            checks.doMorePromotions = {
                status: 'unknown',
                reason: '更多推广的移动和桌面网页未能全部复核，不能确认完整任务列表已完成'
            }
        }
    }

    for (const key of ['doDesktopSearch', 'doMobileSearch'] as const) {
        if (
            !workers[key] ||
            checks[key]?.status !== 'unknown' ||
            !/最终仪表板读取失败|搜索额度字段缺失/.test(checks[key]!.reason)
        )
            continue
        checks[key] = {
            status: 'unknown',
            reason: '仪表板复核失败；运行日志没有搜索额度证明，需重新读取服务端状态'
        }
    }
}

// 官网 /earn 的积分计数器是客户端同源字段，仪表板接口失败时用它复核搜索完成度
function applyEarnCounters(
    bot: BotContext,
    workers: Config['workers'],
    checks: Partial<Record<Worker, AutorunCheck>>,
    page: {
        desktop: { max: number; progress: number } | null
        mobile: { max: number; progress: number } | null
        boostActivated: boolean | null
    },
    source: string
): void {
    const impression = (pair: { max: number; progress: number } | null) =>
        pair ? [{ pointProgressMax: pair.max, pointProgress: pair.progress } as BasePromotion] : []
    const quotas = new SearchProgress(bot).calculateQuotas({
        pcSearch: impression(page.desktop),
        mobileSearch: impression(page.mobile),
        activityAndQuiz: [],
        dailyPoint: []
    } as never)
    const desktop = quotas.desktop

    if (workers.doDesktopSearch && (!checks.doDesktopSearch || checks.doDesktopSearch.status === 'unknown')) {
        checks.doDesktopSearch = !page.desktop
            ? { status: 'unknown', reason: `${source}未包含桌面搜索额度` }
            : desktop.max === 0
              ? { status: 'notApplicable', reason: `${source}显示当前账户没有桌面搜索额度` }
              : {
                    status: desktop.remaining === 0 ? 'complete' : 'pending',
                    reason: `${source}：桌面搜索=${desktop.earned}/${desktop.max}`
                }
    }

    if (workers.doMobileSearch && (!checks.doMobileSearch || checks.doMobileSearch.status === 'unknown')) {
        checks.doMobileSearch = !page.mobile
            ? { status: 'notApplicable', reason: `${source}显示当前账户没有移动搜索额度` }
            : quotas.mobile.max === 0
              ? { status: 'notApplicable', reason: `${source}显示当前账户没有移动搜索额度` }
              : {
                    status: quotas.mobile.remaining === 0 ? 'complete' : 'pending',
                    reason: `${source}：移动搜索=${quotas.mobile.earned}/${quotas.mobile.max}`
                }
    }

    if (workers.doActivateSearchPerk && checks.doActivateSearchPerk?.status === 'unknown') {
        checks.doActivateSearchPerk =
            page.boostActivated === true
                ? { status: 'complete', reason: `${source}显示今日搜索加成已生效` }
                : page.boostActivated === false
                  ? { status: 'notApplicable', reason: `${source}显示今日没有生效的搜索加成` }
                  : { status: 'unknown', reason: `${source}未返回搜索加成状态` }
    }
}

async function verifySearchWithEarnPage(
    bot: BotContext,
    workers: Config['workers'],
    checks: Partial<Record<Worker, AutorunCheck>>
): Promise<void> {
    const needsDesktop =
        workers.doDesktopSearch && (!checks.doDesktopSearch || checks.doDesktopSearch.status === 'unknown')
    const needsMobile = workers.doMobileSearch && (!checks.doMobileSearch || checks.doMobileSearch.status === 'unknown')
    const needsPerk = workers.doActivateSearchPerk && checks.doActivateSearchPerk?.status === 'unknown'
    if (!needsDesktop && !needsMobile && !needsPerk) return

    const page = await (async () => {
        try {
            return (await bot.mode?.data?.getEarnSearchCounters?.()) ?? null
        } catch {
            return null
        }
    })()
    if (page) applyEarnCounters(bot, workers, checks, page, '官网积分计数器')
}

async function checkDailySearchBonus(bot: BotContext): Promise<AutorunCheck> {
    const page = bot.mainDesktopPage
    if (!page || page.isClosed()) {
        return { status: 'unknown', reason: '桌面浏览器页面不可用，无法复核壁纸应用专属搜索奖励' }
    }
    try {
        const info = await new DailySearchBonusClient(bot).getUserInfo(page)
        const max = typeof info.firstSearchBonusPointsMax === 'number' ? info.firstSearchBonusPointsMax : null
        const earned = typeof info.firstSearchBonusPointsEarned === 'number' ? info.firstSearchBonusPointsEarned : 0
        if (max === null || max <= 0) {
            return { status: 'notApplicable', reason: '当前账户没有壁纸应用专属搜索奖励（壁纸 Widget）' }
        }
        if (earned >= max) {
            return { status: 'complete', reason: `壁纸应用专属搜索奖励已核实：${earned}/${max}` }
        }
        return { status: 'pending', reason: `壁纸应用专属搜索奖励未到账：${earned}/${max}` }
    } catch (error) {
        return {
            status: 'unknown',
            reason: `壁纸应用专属搜索奖励复核失败：${error instanceof Error ? error.message : String(error)}`
        }
    }
}

export async function verifyAutorunTasks(bot: BotContext): Promise<void> {
    if (process.env.REWARDS_AUTORUN !== '1') return
    const workers = bot.config.workers
    const checks: Partial<Record<Worker, AutorunCheck>> = {}

    await checkDashboard(bot, workers, checks)
    await verifyWebChecks(bot, workers, checks)
    await verifySearchWithEarnPage(bot, workers, checks)
    if (workers.doDailySearchBonus) {
        checks.doDailySearchBonus = await checkDailySearchBonus(bot)
    }
    if (workers.doRewardsAppSearchBonus) {
        try {
            const check = await bot.mode?.actions?.verifyRewardsAppBonus?.()
            if (check) checks.doRewardsAppSearchBonus = check
        } catch {
            checks.doRewardsAppSearchBonus = { status: 'unknown', reason: '最终rewards应用专属搜索奖励网页复核失败' }
        }
    }
    if (workers.doOutlookExplore) {
        try {
            const check = await bot.mode?.actions?.verifyOutlookExplore?.()
            if (check) checks.doOutlookExplore = check
        } catch {
            checks.doOutlookExplore = { status: 'unknown', reason: '最终 Outlook 面板积分网页复核失败' }
        }
    }

    const appKeys: Worker[] = ['doReadToEarn', 'doDailyCheckIn', 'doAppPromotions']
    if (appKeys.some(key => workers[key])) {
        try {
            const appToken = bot.accessTokens?.mobile ?? ''
            if (!appToken) throw new Error('App token unavailable')
            const app = await bot.appPlatform?.getDashboard?.()
            if (!app || app.code !== 0 || !Array.isArray(app.response?.promotions))
                throw new Error('App dashboard invalid')
            if (workers.doReadToEarn) {
                const progress = getReadToEarnProgress(app)
                checks.doReadToEarn = !progress
                    ? { status: 'notApplicable', reason: '当前没有阅读活动' }
                    : {
                          status: progress.complete ? 'complete' : 'pending',
                          reason: `阅读=${progress.articles}/${progress.articleMax}，积分=${progress.points}/${progress.pointMax}`
                      }
            }
            if (workers.doAppPromotions) {
                const offers = app.response.promotions.filter(
                    offer => offer.attributes.type === 'sapphire' && offer.attributes.offerid
                )
                const pending = offers.filter(offer => offer.attributes.complete?.toLowerCase() === 'false')
                checks.doAppPromotions = offers.some(
                    offer => !['true', 'false'].includes(offer.attributes.complete?.toLowerCase() ?? '')
                )
                    ? { status: 'unknown', reason: '应用推广缺少完成字段' }
                    : {
                          status: !offers.length ? 'notApplicable' : pending.length ? 'pending' : 'complete',
                          reason: `服务端未完成应用推广=${pending.length}`
                      }
            }
            if (workers.doDailyCheckIn) {
                checks.doDailyCheckIn = checkLegacyAppCheckIn(app.response.promotions)
            }
        } catch {
            const reason = bot.accessTokens?.mobile
                ? '最终 App 仪表板无法读取'
                : 'App 访问令牌未取得，相关任务未执行；需恢复 App 登录连接后重试'
            for (const key of appKeys) if (workers[key]) checks[key] = { status: 'unknown', reason }
        }
    }

    if (workers.doDailyCheckIn) {
        try {
            const web = await bot.mode?.data?.getBingAppCheckInStatus?.()
            if (web && (web.status !== 'unknown' || checks.doDailyCheckIn?.status !== 'complete')) {
                checks.doDailyCheckIn = web
            }
        } catch {
            if (checks.doDailyCheckIn?.status === 'unknown' || checks.doDailyCheckIn?.status === 'notApplicable') {
                checks.doDailyCheckIn = {
                    status: 'unknown',
                    reason: 'Bing App 连续签到尚未核实：新版网页读取失败，旧 App 状态无有效完成证明'
                }
            }
        }
    }

    if (workers.doPunchCards) {
        try {
            const check = await bot.mode?.actions?.verifyPunchCards?.()
            if (check) checks.doPunchCards = check
        } catch {
            checks.doPunchCards = { status: 'unknown', reason: '最终打卡网页复核失败' }
        }
    }

    bot.logger.info('main', 'AUTORUN-VERIFY', JSON.stringify({ workers: checks }))
}
