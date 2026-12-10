import { useRenderedDailySet } from './parsers/RenderedDailySet'
import { browserTimeout } from '../../browser/BrowserTiming'
import { HttpError, isTerminalHttpError } from '../../network/HttpError'
import type { TaskDataSource } from '../types/DataSource'
import type { BrowserContext, Page } from 'patchright'

import { URLs } from '../../constants/urls'
import { BrowserTaskPage } from '../../browser/BrowserTaskPage'
import type { RewardsState } from '../types/RewardsState'
import type { BotContext } from '../../core/BotContext'
import { mapFlyoutToDashboard, type RewardsFlyoutData } from '../shared/data/FlyoutMapper'
import { readRewardCards } from './parsers/RewardCardParser'
import { extractFlyoutViewModel } from './parsers/FlyoutPageParser'
import { browserTaskPass } from './BrowserTaskPass'
import { BrowserRewardNavigator } from './actions/BrowserRewardNavigator'
import type { EarnSearchCounters } from '../shared/parsers/RewardsPageParser'
import { checkDailySetPage, type DailySetCheck } from '../shared/parsers/DailySetStatus'
import { checkBingAppStreak, type CheckInCheck } from '../app/BingAppCheckInStatus'
import {
    checkMoreActivitiesDom,
    collectMoreActivitiesDom,
    combineMoreActivitiesChecks,
    matchMoreActivitiesOffers,
    type MoreActivitiesCheck,
    type MoreActivitiesPage
} from '../shared/parsers/MoreActivitiesStatus'

export class BrowserRewardsData implements TaskDataSource {
    constructor(
        private readonly bot: BotContext,
        private readonly getActivePage: () => Page | null
    ) {}

    private pending = new WeakMap<BrowserContext, Promise<RewardsState>>()
    private lastSource: RewardsState['sourceInfo'] | undefined

    reset(): void {
        this.pending = new WeakMap()
        this.lastSource = undefined
    }

    async bootstrap(): Promise<void> {
        this.bot.nextActions = {}
        this.bot.nextRouterStateTree = ''
        this.bot.logger.debug(this.bot.isMobile, 'BOOTSTRAP', '浏览器上下文就绪 | userDataSource=rewards-api')
    }

    async getTaskData(): Promise<RewardsState> {
        const pass = browserTaskPass.getStore()
        if (pass?.surface === 'earn' && pass.readEarn) return pass.readEarn()
        const sourcePage = this.getActivePage()
        if (!sourcePage) throw new Error('Browser mode requires an open browser page')

        const context = sourcePage.context()
        const pending = this.pending.get(context)
        if (pending) return pending
        const request = this.readFlyoutTasks(sourcePage)
        this.pending.set(context, request)
        try {
            return await request
        } finally {
            this.pending.delete(context)
        }
    }

    private async readFlyoutTasks(source: Page): Promise<RewardsState> {
        const account = await this.bot.rewards.getDashboardData()
        const pass = browserTaskPass.getStore()
        const passPage = pass?.surface === 'flyout' ? pass.page : undefined
        const task = passPage ? undefined : await BrowserTaskPage.create(source)
        const page = passPage ?? task!.page
        try {
            const navigator = new BrowserRewardNavigator(this.bot)
            await navigator.openFlyout(page, true)

            const payload: RewardsFlyoutData = extractFlyoutViewModel(await page.content())
            let dashboard = mapFlyoutToDashboard(payload, account)
            const expectedDailyCards = Math.max(
                0,
                ...Object.values(dashboard.dashboard.dailySetPromotions).map(items => items.length)
            )
            if (expectedDailyCards || (await page.locator('#daily_set_card').count())) {
                if (expectedDailyCards) {
                    await page
                        .waitForFunction(
                            expected => document.querySelectorAll('#daily_set_card a[href]').length >= expected,
                            expectedDailyCards,
                            { timeout: browserTimeout(this.bot, 'optional'), polling: 100 }
                        )
                        .catch(error => {
                            this.bot.signal.throwIfAborted()
                            this.bot.logger.debug(
                                this.bot.isMobile,
                                'DAILY-SET',
                                `Rendered Daily Set readiness unavailable; using displayed cards only | expectedCards=${expectedDailyCards} | ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`
                            )
                        })
                }
                const cards = await readRewardCards(page, page.locator('#daily_set_card a[href]'))
                const today = this.bot.utils.formatDate(Date.now(), this.bot.userData.timezone)
                const modelDates = Object.keys(dashboard.dashboard.dailySetPromotions)
                dashboard = useRenderedDailySet(dashboard, cards, today)
                this.bot.logger.debug(
                    this.bot.isMobile,
                    'DAILY-SET',
                    `Using rendered Daily Set | localDate=${today} | modelDates=${modelDates.join(',')} | renderedCards=${cards.filter(card => card.visible).length} | offerIds=${dashboard.dashboard.dailySetPromotions[today]!.map(item => item.offerId).join(',')}`
                )
            }
            const dailySetCount = Object.values(dashboard.dashboard.dailySetPromotions ?? {}).flat().length
            const moreCount = dashboard.dashboard.morePromotions?.length ?? 0
            const metadata = dashboard.sourceInfo?.metadata
            this.bot.logger.debug(
                this.bot.isMobile,
                'BROWSER-MODE',
                `读取渲染后的 Bing 奖励浮层 | 每日任务=${dailySetCount} | 更多推广=${moreCount}` +
                    ` | sections=${metadata?.parsedSections.length ?? 0}` +
                    ` | promotionSections=${metadata?.promotionSections.length ?? 0}` +
                    ` | catalogItems=${metadata?.catalogItemCount ?? 0}` +
                    ` | orders=${metadata?.orderCount ?? 0}` +
                    ` | suggestions=${metadata?.suggestedSearchCount ?? 0}`
            )
            this.lastSource = dashboard.sourceInfo
            return dashboard
        } finally {
            await task?.close()
        }
    }

    async getPageHtml(url: string, route: string): Promise<string | null> {
        const source = this.getActivePage()
        if (!source) return null
        const pass = browserTaskPass.getStore()
        const passPage = route === '/earn' && pass?.surface === 'earn' && !pass.page?.isClosed() ? pass.page : undefined
        const task = passPage
            ? undefined
            : await (new URL(url).origin === URLs.rewards.origin
                  ? BrowserTaskPage.createRewards(source)
                  : BrowserTaskPage.create(source))
        const page = passPage ?? task!.page

        try {
            if (route === '/earn') {
                await new BrowserRewardNavigator(this.bot).openEarn(page, true)
            } else {
                const response = await page.goto(url, {
                    waitUntil: 'domcontentloaded',
                    timeout: browserTimeout(this.bot, 'navigation')
                })
                if (!response?.ok()) {
                    const status = response?.status() ?? 0
                    throw new HttpError(
                        status,
                        { status, headers: response?.headers() ?? {} },
                        `Rendered Rewards page returned status ${status}`
                    )
                }
                await this.bot.browser.utils.dismissMessages(page)
            }
            return await page.content()
        } catch (error) {
            this.bot.signal.throwIfAborted()
            if (isTerminalHttpError(error)) throw error
            this.bot.logger.warn(
                this.bot.isMobile,
                'BROWSER-MODE',
                `页面读取失败 | 路由=${route} | ${error instanceof Error ? error.message : String(error)}`
            )
            return null
        } finally {
            await task?.close()
        }
    }

    // ---- 网页复核 ----

    isPartialDashboard(): boolean {
        return this.lastSource?.source === 'bing-flyout'
    }

    async getEarnSearchCounters(): Promise<EarnSearchCounters | null> {
        try {
            const html = await this.getPageHtml(URLs.rewards.earn, '/earn')
            if (!html) return null
            const counters = this.bot.pageParser.earnSearchCounters(html)
            if (counters) {
                this.bot.logger.info(
                    this.bot.isMobile,
                    'SEARCH-COUNTERS-VERIFY',
                    `官网积分计数器 | 桌面=${describeCounter(counters.desktop)}` +
                        ` | 移动=${describeCounter(counters.mobile)}` +
                        ` | 搜索加成已激活=${counters.boostActivated ?? 'unknown'}`
                )
            }
            return counters
        } catch (error) {
            this.bot.signal.throwIfAborted()
            this.bot.logger.debug(
                this.bot.isMobile,
                'SEARCH-COUNTERS-VERIFY',
                `官网积分计数器读取失败 | 信息=${error instanceof Error ? error.message : String(error)}`
            )
            return null
        }
    }

    async getDailySetStatus(): Promise<DailySetCheck> {
        const page = await this.createVerificationPage(this.bot.isMobile)
        try {
            await page.goto(`${URLs.rewards.dashboard}?section=dailyset`, {
                waitUntil: 'domcontentloaded',
                timeout: browserTimeout(this.bot, 'navigation')
            })
            await page
                .locator('section#dailyset:visible')
                .first()
                .waitFor({ state: 'visible', timeout: browserTimeout(this.bot, 'optional') })
            const snapshot = this.bot.pageParser.snapshotPage(await page.content())
            const result = checkDailySetPage(snapshot.streaks, snapshot.offers)
            this.bot.logger.info(
                this.bot.isMobile,
                'DAILY-SET',
                `每日任务（Daily Set）网页复核 | status=${result.status} | ${result.reason}`
            )
            return result
        } finally {
            await page.close().catch(() => undefined)
        }
    }

    async getMoreActivitiesStatus(): Promise<MoreActivitiesCheck> {
        return (await this.readMoreActivitiesPage(false)).check
    }

    async getBingAppCheckInStatus(): Promise<CheckInCheck> {
        const page = await this.createVerificationPage(this.bot.isMobile)
        try {
            await page.goto(`${URLs.rewards.earn}?section=streaks`, {
                waitUntil: 'domcontentloaded',
                timeout: browserTimeout(this.bot, 'navigation')
            })
            await page
                .locator('section#streaks:visible')
                .first()
                .waitFor({ state: 'visible', timeout: browserTimeout(this.bot, 'optional') })
            const snapshot = this.bot.pageParser.snapshotPage(await page.content())
            const result = checkBingAppStreak(snapshot.streaks)
            this.bot.logger.info(
                this.bot.isMobile,
                'DAILY-CHECK-IN',
                `Bing App 连续签到网页复核 | status=${result.status} | ${result.reason}`
            )
            return result
        } finally {
            await page.close().catch(() => undefined)
        }
    }

    async getMoreActivitiesPage(): Promise<MoreActivitiesPage> {
        return this.readMoreActivitiesPage(true)
    }

    async getMoreActivitiesStatusForDevices(): Promise<MoreActivitiesCheck> {
        const read = async (isMobile: boolean): Promise<MoreActivitiesCheck> => {
            try {
                return (await this.readMoreActivitiesPage(false, isMobile)).check
            } catch {
                return {
                    status: 'unknown',
                    reason: `${isMobile ? '移动' : '桌面'}网页读取失败，不能确认完整任务列表`
                }
            }
        }
        const mobile = await read(true)
        const desktop = await read(false)
        const result = combineMoreActivitiesChecks(mobile, desktop)
        this.bot.logger.info(this.bot.isMobile, 'WEB-PROMOTIONS-VERIFY', `${result.status} | ${result.reason}`)
        return result
    }

    private async createVerificationPage(isMobile: boolean): Promise<Page> {
        const mainPage = isMobile ? this.bot.mainMobilePage : this.bot.mainDesktopPage
        if (!mainPage || mainPage.isClosed()) throw new Error('网页复核需要有效的浏览器会话')
        return mainPage.context().newPage()
    }

    private async readMoreActivitiesPage(
        includeOffers: boolean,
        isMobile = this.bot.isMobile
    ): Promise<MoreActivitiesPage> {
        const page = await this.createVerificationPage(isMobile)
        try {
            await page.goto(URLs.rewards.earn, {
                waitUntil: 'domcontentloaded',
                timeout: browserTimeout(this.bot, 'navigation')
            })
            // 流式渲染/hydration 期间可能同时挂载新旧两个区块，先等页面稳定
            await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined)
            const section = page.locator('section#moreactivities')
            await section.waitFor({ state: 'visible', timeout: browserTimeout(this.bot, 'optional') })
            const collapsed = section.locator('button[aria-expanded="false"]')
            if ((await collapsed.count()) === 1) await collapsed.click({ timeout: 5000 })
            await section.locator('.grid').first().waitFor({ state: 'visible', timeout: 10000 })
            const dom = await page.evaluate(collectMoreActivitiesDom)
            const result = checkMoreActivitiesDom(dom)
            this.bot.logger.info(isMobile, 'WEB-PROMOTIONS-VERIFY', `${result.status} | ${result.reason}`)
            const offers =
                includeOffers && ['pending', 'complete'].includes(result.status)
                    ? matchMoreActivitiesOffers(dom, this.bot.pageParser.snapshotPage(await page.content()).offers)
                    : []
            return { check: result, offers }
        } finally {
            await page.close().catch(() => undefined)
        }
    }
}

function describeCounter(counter: { max: number; progress: number } | null): string {
    return counter ? `${counter.progress}/${counter.max}` : '无此额度'
}
