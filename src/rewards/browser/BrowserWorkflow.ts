import type { AccountWorkflow } from '../../core/AccountWorkflow'
import type { BotContext } from '../../core/BotContext'
import type { Account } from '../../core/Account'
import type { AccountRunResult } from '../../core/RunTypes'
import type { RewardsState } from '../types/RewardsState'
import { AppActivityRunner } from '../app/AppActivityRunner'
import { createBrowserPlan, type BrowserPlan } from './BrowserPlan'
import { executionContext } from '../../core/ExecutionContext'
import { markConfirmedBrowserOffers } from './BrowserTaskPass'
import { EdgeTask } from '../shared/edge/EdgeTask'
import { BrowserSearchApiReport } from './search/BrowserSearchApiReport'
import { verifyAutorunTasks } from '../AutorunVerification'
import { URLs } from '../../constants/urls'

interface MobileResult {
    mobilePoints: number | null
    bonusPoints: number | null
}

export class BrowserWorkflow implements AccountWorkflow {
    private readonly confirmed = new Set<string>()
    private readonly edgeBrowsing: EdgeTask
    // autorun 需要在收尾阶段继续用浏览器做网页复核，因此把会话保留到最后
    private keepSessions = false

    constructor(private readonly bot: BotContext) {
        this.edgeBrowsing = new EdgeTask(bot)
    }

    async run(account: Account, initialData: RewardsState): Promise<AccountRunResult> {
        this.keepSessions = process.env.REWARDS_AUTORUN === '1'
        const initialPoints = initialData.dashboard.userStatus.availablePoints
        const parallel = this.bot.config.searchSettings.parallelSearching
        let desktopPoints: number | null = 0
        let mobile: MobileResult = { mobilePoints: 0, bonusPoints: 0 }
        let finalPoints: number
        const apiSearchReport = new BrowserSearchApiReport(this.bot)
        let apiReportPoints: number | null | undefined

        try {
            const earnable = await this.bot.rewards.getWebPoints(initialData)
            const workers = this.bot.config.workers
            const appWorkers = workers.doDailyCheckIn || workers.doAppPromotions || workers.doReadToEarn
            this.bot.logger.event(
                'main',
                'POINTS',
                `今日可赚取 | 移动端: ${earnable.mobileSearchAvailable ? earnable.mobileSearchPoints : 'unknown'}` +
                    ` | 浏览器: ${earnable.desktopSearchAvailable ? earnable.desktopSearchPoints : 'unknown'}` +
                    ` | 应用: ${appWorkers ? '等待移动端登录' : 'disabled'} | ${account.email} | 语言: ${this.bot.accountLocale.locale}`,
                {
                    kind: 'quota',
                    mobile: earnable.mobileSearchAvailable ? earnable.mobileSearchPoints : null,
                    browser: earnable.desktopSearchAvailable ? earnable.desktopSearchPoints : null,
                    app: appWorkers ? null : 0,
                    appState: appWorkers ? 'pending' : 'disabled',
                    locale: this.bot.accountLocale.locale
                }
            )
            this.edgeBrowsing.start(initialData)
            const taskData = await this.runWebTasks(initialData)
            const plan = await this.plan(taskData)
            this.bot.logger.debug(
                'main',
                'BROWSER-MODE',
                parallel
                    ? '并行搜索：桌面端搜索的同时，移动端执行 App 任务、剩余任务与搜索'
                    : '串行会话：先完成并关闭桌面端，再打开移动端'
            )
            if (workers.doDailySearchBonus) {
                await executionContext.run({ account, isMobile: false }, () => this.bot.activities.dailySearchBonus())
            }
            if (workers.doRewardsAppSearchBonus) {
                await executionContext.run({ account, isMobile: false }, () =>
                    this.bot.activities.rewardsAppSearchBonus()
                )
            }

            const runDesktop = async (): Promise<void> => {
                try {
                    if (plan.doDesktop) desktopPoints = await this.bot.searchManager.searchDesktop(account)
                } finally {
                    if (!this.bot.signal.aborted) apiReportPoints = await apiSearchReport.run(account)
                }
            }

            if (parallel) {
                const results = await Promise.allSettled([
                    runDesktop(),
                    (async () => {
                        if (plan.needsMobileSession) mobile = await this.runMobile(account, plan, taskData)
                    })()
                ])
                const failed = results.find(result => result.status === 'rejected')
                if (failed?.status === 'rejected') throw failed.reason
                finalPoints = await this.finishBalance()
                if (this.edgeBrowsing.running) {
                    await this.edgeBrowsing.wait()
                    finalPoints = await this.finishBalance()
                }
                if (!this.keepSessions) await this.bot.sessions.closePlatform(account, false)
            } else {
                await runDesktop()
                const afterDesktop = await this.finishPhase()
                const mobilePlan = await this.plan(afterDesktop)
                finalPoints = afterDesktop.dashboard.userStatus.availablePoints
                if (!mobilePlan.needsMobileSession) {
                    if (this.edgeBrowsing.running || apiReportPoints !== undefined) {
                        await this.edgeBrowsing.wait()
                        finalPoints = await this.finishBalance()
                    }
                }
                await this.edgeBrowsing.desktopReleased()
                if (!this.keepSessions) await this.bot.sessions.closePlatform(account, false)

                if (mobilePlan.needsMobileSession) {
                    mobile = await this.runMobile(account, mobilePlan, afterDesktop, async () => {
                        await this.edgeBrowsing.wait()
                        finalPoints = await this.finishBalance()
                    })
                } else {
                    this.bot.logger.debug('main', 'BROWSER-MODE', '跳过移动端：没有剩余任务、移动搜索或 App 工作')
                }
            }

            this.bot.searchManager.logSummary({
                mobile: mobile.mobilePoints,
                desktop: desktopPoints,
                bonus: mobile.bonusPoints,
                ...(apiReportPoints !== undefined ? { apiReport: apiReportPoints } : {})
            })

            // autorun：会话保留到复核结束，设备可能在本轮之后才渲染出新卡片
            if (this.keepSessions) {
                // 双端网页复核需要移动端会话；本轮未打开时补开一次（复用已保存登录态）
                if (this.bot.config.workers.doMorePromotions || this.bot.config.workers.doMobileSearch) {
                    await this.ensureMobileSession(account)
                }
                if (this.bot.config.workers.doMorePromotions) {
                    await this.finalWebSweep(account)
                    finalPoints = await this.bot.rewards.getCurrentPoints().catch(() => finalPoints)
                }

                try {
                    await verifyAutorunTasks(this.bot)
                } catch (error) {
                    this.bot.logger.warn(
                        'main',
                        'AUTORUN-VERIFY',
                        `最终任务复核失败，不影响任务执行结果 | 信息=${error instanceof Error ? error.message : String(error)}`
                    )
                }

                const chinaDay = (): string =>
                    new Intl.DateTimeFormat('en-CA', {
                        timeZone: 'Asia/Shanghai',
                        year: 'numeric',
                        month: '2-digit',
                        day: '2-digit'
                    }).format(new Date())
                const beforeDay = chinaDay()
                let earned: number | null = null
                try {
                    const html = await this.bot.rewards.getRewardsPageHtml(URLs.rewards.earn, '/earn')
                    if (html) earned = this.bot.pageParser.dailyPointsFromPage(html)
                } catch {
                    // 数据缺失保持 unknown，绝不回退成余额差值
                }
                const day = chinaDay()
                if (beforeDay !== day) earned = null
                this.bot.logger.info(
                    'main',
                    'DAILY-POINTS',
                    JSON.stringify({
                        day,
                        earned,
                        source: 'rewards-earn-pointsCounters',
                        checkedAt: new Date().toISOString()
                    })
                )

                // 复核结束后再释放浏览器
                await this.bot.sessions.closePlatform(account, false).catch(() => undefined)
                await this.bot.sessions.closePlatform(account, true).catch(() => undefined)
            }

            const collectedPoints = finalPoints - initialPoints
            this.bot.logger.debug(
                'main',
                'FLOW',
                `积分已收集 | 获得积分=${collectedPoints} | 现余额=${finalPoints} | 账户=${account.email}`
            )
            return { initialPoints, collectedPoints }
        } finally {
            try {
                if (!this.bot.signal.aborted) await apiSearchReport.run(account)
            } finally {
                await this.edgeBrowsing.cancel()
            }
        }
    }

    private runMobile(
        account: Account,
        plan: BrowserPlan,
        data: RewardsState,
        finish?: () => Promise<void>
    ): Promise<MobileResult> {
        return executionContext.run({ isMobile: true, account }, async () => {
            try {
                await this.bot.sessions.signIn(account, true, plan.appApiWorkers.length > 0)
                this.bot.logger.info(
                    'main',
                    'BROWSER-MODE',
                    `已打开移动端会话：${plan.mobileSessionReasons.join(', ')}`
                )
                await this.runAppTasks()
                await this.runWebTasks(data)
                const searches = await this.plan()
                const result: MobileResult = {
                    mobilePoints: searches.doMobile ? await this.bot.searchManager.searchMobile(account) : 0,
                    bonusPoints: searches.doBonusSearches ? await this.bot.searchManager.bonusMobile(account) : 0
                }
                await finish?.()
                return result
            } finally {
                if (!this.keepSessions) await this.bot.sessions.closePlatform(account, true)
            }
        })
    }

    private async plan(data?: RewardsState): Promise<BrowserPlan> {
        data ??= await this.bot.rewards.getTaskData()
        data = markConfirmedBrowserOffers(data, this.confirmed)
        const searches = await this.bot.searchManager.planSearches(data)
        return createBrowserPlan(
            this.bot.config,
            searches,
            data.dashboard,
            this.bot.utils.formatDate(Date.now(), this.bot.userData.timezone)
        )
    }

    private async runWebTasks(data: RewardsState): Promise<RewardsState> {
        const run = this.bot.mode.actions.runWebTasks
        if (!run) throw new Error('Browser task runner unavailable')
        return run(data, this.confirmed)
    }

    private async runAppTasks(): Promise<void> {
        const app = new AppActivityRunner(this.bot)
        const prepared = await app.prepare()
        await app.run(prepared)
    }

    // autorun 的双端网页复核需要移动端会话；本轮未打开时补开一次，复用已保存登录态
    private async ensureMobileSession(account: Account): Promise<void> {
        const page = this.bot.mainMobilePage
        if (page && !page.isClosed()) return
        try {
            await this.bot.sessions.signIn(account, true, false)
        } catch (error) {
            this.bot.logger.debug(
                'main',
                'BROWSER-MODE',
                `补开移动端复核会话失败 | 信息=${error instanceof Error ? error.message : String(error)}`
            )
        }
    }

    // 移动端与桌面端各再跑一次更多推广：设备可能在首轮之后才渲染出新卡片
    private async finalWebSweep(account: Account): Promise<void> {
        const sweep = async (isMobile: boolean): Promise<void> => {
            try {
                await executionContext.run({ isMobile, account }, async () => {
                    await this.bot.activities.runMorePromotions(await this.bot.rewards.getDashboardData())
                })
            } catch (error) {
                this.bot.logger.warn(
                    'main',
                    'MORE-PROMOTIONS',
                    `最终${isMobile ? '移动' : '桌面'}仪表板复核失败，保留此前任务结果 | 信息=${error instanceof Error ? error.message : String(error)}`
                )
            }
        }
        await sweep(true)
        await sweep(false)
    }

    private async finishBalance(): Promise<number> {
        if (this.bot.config.workers.doClaimBonusPoints) await this.bot.activities.claimBonusPoints()
        await this.bot.rewards.logStreaks()
        return this.bot.rewards.getCurrentPoints()
    }

    private async finishPhase(): Promise<RewardsState> {
        if (this.bot.config.workers.doClaimBonusPoints) await this.bot.activities.claimBonusPoints()
        const data = await this.bot.rewards.getTaskData()
        this.bot.userData.currentPoints = data.dashboard.userStatus.availablePoints
        await this.bot.rewards.logStreaks()
        return data
    }
}
