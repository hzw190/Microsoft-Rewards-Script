import { activityFailure, activityResult } from '../../shared/ActivityResult'
import { browserTimeout } from '../../../browser/BrowserTiming'
import { BrowserTaskPage } from '../../../browser/BrowserTaskPage'
import type { Page } from 'patchright'

import { URLs } from '../../../constants/urls'
import { BaseActivity } from '../../shared/activities/BaseActivity'
import { browserTaskPass } from '../BrowserTaskPass'
import { readPunchCardParents, type RenderedPunchCard } from '../parsers/PunchCardPageParser'
import { BrowserRewardNavigator } from './BrowserRewardNavigator'
import type { PunchCardCheck } from '../../shared/parsers/PunchCardStatus'
import {
    classifyDesktopRewardsQuest,
    isDesktopRewardsWeeklyQuest
} from '../../shared/parsers/DesktopRewardsQuestStatus'

const LOG_TAG = 'REWARDS-APP-BONUS'

// rewards应用专属搜索奖励：Rewards 桌面奖励应用每周专属任务。
// 页面只在当天解锁一个按钮，链接是带 form=ML2Y2H 的必应搜索。
// 必须用 Rewards 桌面应用指纹上下文打开，必应才会按应用来源给该任务记分。
export class RewardsAppSearchBonus extends BaseActivity {
    private readonly navigator = new BrowserRewardNavigator(this.bot)

    async run(): Promise<void> {
        const sourcePage = browserTaskPass.getStore()?.page ?? this.navigator.getActivePage()
        if (!sourcePage || sourcePage.isClosed()) {
            this.bot.logger.warn(this.bot.isMobile, LOG_TAG, 'rewards应用专属搜索奖励未确认：浏览器页面不可用')
            return
        }

        let task: BrowserTaskPage | undefined
        try {
            await this.navigator.openEarn(sourcePage)
            const parents = await readPunchCardParents(sourcePage)
            const desktopQuests = parents.filter(
                parent => isDesktopRewardsWeeklyQuest(parent.offerId) && !parent.complete
            )
            if (!desktopQuests.length) {
                this.bot.logger.info(this.bot.isMobile, LOG_TAG, 'rewards应用专属搜索奖励没有已解锁待办')
                return
            }
            task = await BrowserTaskPage.createRewards(sourcePage)
            for (const parent of desktopQuests) {
                try {
                    await this.solveDesktopQuest(task.page, parent)
                } catch (error) {
                    this.bot.signal.throwIfAborted()
                    this.bot.recordActivity('rewards-app-bonus', activityFailure(error, parent.offerId))
                    this.bot.logger.warn(
                        this.bot.isMobile,
                        LOG_TAG,
                        `rewards应用专属搜索奖励处理失败 | offerId=${parent.offerId} | ${error instanceof Error ? error.message : String(error)}`
                    )
                }
            }
        } catch (error) {
            this.bot.signal.throwIfAborted()
            this.bot.recordActivity('rewards-app-bonus', activityFailure(error))
            this.bot.logger.warn(
                this.bot.isMobile,
                LOG_TAG,
                `rewards应用专属搜索奖励无法开始 | ${error instanceof Error ? error.message : String(error)}`
            )
        } finally {
            await task?.close()
        }
    }

    private async solveDesktopQuest(page: Page, parent: RenderedPunchCard): Promise<void> {
        const questUrl = URLs.rewards.quest(parent.offerId)
        const processed = new Set<string>()
        for (let attempt = 0; attempt < 8; attempt++) {
            this.bot.signal.throwIfAborted()
            await page.goto(questUrl, {
                waitUntil: 'domcontentloaded',
                timeout: browserTimeout(this.bot, 'navigation')
            })
            await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined)
            const details = this.bot.pageParser.snapshotQuestDetails(await page.content())
            const target = details.rows
                .map((row, index) => ({ row, index, action: row.actions[0] }))
                .find(
                    ({ row, index, action }) =>
                        index > 0 &&
                        !row.complete &&
                        action?.isLocked === false &&
                        Boolean(action.href) &&
                        !processed.has(action.offerId)
                )
            const action = target?.action
            if (!target || !action || !action.href) {
                if (attempt === 0) {
                    const remaining = details.rows.filter(row => !row.complete).length
                    this.bot.logger.info(
                        this.bot.isMobile,
                        LOG_TAG,
                        `rewards应用专属搜索奖励没有已解锁待办 | offerId=${parent.offerId} | 未完成=${remaining}`
                    )
                }
                return
            }
            const { row } = target
            const href = action.href
            const query = new URL(href).searchParams.get('q') ?? ''
            processed.add(action.offerId)
            this.bot.logger.info(
                this.bot.isMobile,
                LOG_TAG,
                `开始rewards应用专属搜索奖励 | offerId=${action.offerId} | title=${JSON.stringify(row.title)} | query=${JSON.stringify(query)}`
            )
            const link = page.locator(`a[href="${href}"]`).first()
            if (!(await link.count())) throw new Error(`未找到rewards应用专属搜索奖励按钮 | offerId=${action.offerId}`)
            const popupPromise = page.waitForEvent('popup', { timeout: 10000 }).catch(() => null)
            await link.click()
            let searchPage = await popupPromise
            let closeSearch = false
            if (!searchPage) {
                searchPage = await page.context().newPage()
                closeSearch = true
                await searchPage
                    .goto(href, {
                        waitUntil: 'domcontentloaded',
                        timeout: browserTimeout(this.bot, 'navigation'),
                        referer: questUrl
                    })
                    .catch(() => undefined)
            }
            try {
                await searchPage
                    .waitForLoadState('domcontentloaded', { timeout: browserTimeout(this.bot, 'navigation') })
                    .catch(() => undefined)
                await this.bot.utils.wait(5000)
                this.bot.logger.debug(
                    this.bot.isMobile,
                    LOG_TAG,
                    `rewards应用专属搜索奖励搜索已打开 | offerId=${action.offerId} | title=${JSON.stringify(await searchPage.title().catch(() => ''))}`
                )
            } finally {
                if (closeSearch || searchPage !== page) await searchPage.close().catch(() => undefined)
            }
            let verified = false
            for (let check = 1; check <= 3 && !verified; check++) {
                if (check > 1) await this.bot.utils.wait(2500)
                await page.goto(questUrl, {
                    waitUntil: 'domcontentloaded',
                    timeout: browserTimeout(this.bot, 'navigation')
                })
                await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined)
                const after = this.bot.pageParser.snapshotQuestDetails(await page.content())
                verified = Boolean(after.rows.find(candidate => candidate.title === row.title)?.complete)
            }
            if (!verified) {
                this.bot.recordActivity(
                    'rewards-app-bonus',
                    activityResult('unconfirmed', 'offer-not-confirmed', action.offerId)
                )
                this.bot.logger.warn(
                    this.bot.isMobile,
                    LOG_TAG,
                    `rewards应用专属搜索奖励未确认完成 | offerId=${action.offerId} | title=${JSON.stringify(row.title)}`
                )
                return
            }
            this.bot.logger.success(
                this.bot.isMobile,
                LOG_TAG,
                `rewards应用专属搜索奖励已完成 | offerId=${action.offerId} | title=${JSON.stringify(row.title)} | query=${JSON.stringify(query)}`
            )
        }
        this.bot.logger.warn(
            this.bot.isMobile,
            LOG_TAG,
            `rewards应用专属搜索奖励处理次数达到上限 | offerId=${parent.offerId}`
        )
    }

    // 供 AUTORUN-VERIFY 使用：不执行任务，只读任务详情页汇总完成状态
    async verify(): Promise<PunchCardCheck> {
        const sourcePage = browserTaskPass.getStore()?.page ?? this.navigator.getActivePage()
        if (!sourcePage || sourcePage.isClosed()) {
            return { status: 'unknown', reason: 'rewards应用专属搜索奖励复核需要有效的浏览器会话' }
        }
        try {
            await this.navigator.openEarn(sourcePage)
            const parents = await readPunchCardParents(sourcePage)
            if (!parents.length) {
                return {
                    status: 'unknown',
                    reason: 'rewards应用专属搜索奖励列表未能完整读取，不能把空解析结果当成无任务'
                }
            }
            const desktopQuests = parents.filter(parent => isDesktopRewardsWeeklyQuest(parent.offerId))
            if (!desktopQuests.length) {
                return { status: 'notApplicable', reason: '当前列表没有rewards应用专属搜索奖励' }
            }
            const checks: PunchCardCheck[] = []
            for (const parent of desktopQuests) checks.push(await this.verifyDesktopQuest(parent))
            const status = checks.some(check => check.status === 'unknown')
                ? 'unknown'
                : checks.some(check => check.status === 'pending')
                  ? 'pending'
                  : checks.some(check => check.status === 'deferred')
                    ? 'deferred'
                    : 'complete'
            return { status, reason: checks.map(check => check.reason).join('；') }
        } catch (error) {
            return {
                status: 'unknown',
                reason: `rewards应用专属搜索奖励复核失败 | ${error instanceof Error ? error.message : String(error)}`
            }
        }
    }

    private async verifyDesktopQuest(parent: RenderedPunchCard): Promise<PunchCardCheck> {
        try {
            const html = await this.bot.mode.data.getPageHtml?.(
                URLs.rewards.quest(parent.offerId),
                `/earn/quest/${parent.offerId}`
            )
            if (!html) return { status: 'unknown', reason: 'rewards应用专属搜索奖励详情页面读取失败' }
            const details = this.bot.pageParser.snapshotQuestDetails(html)
            const check = classifyDesktopRewardsQuest(details, parent.offerId)
            if (check.status === 'unknown') return { status: 'unknown', reason: check.reason }
            if (check.status === 'expired') return { status: 'deferred', reason: '此每周活动已到期' }
            const incomplete = check.tasks.filter(task => task.status !== 'complete')
            const unlocked = incomplete.filter(task => task.evidence === 'serverUnlocked')
            if (unlocked.length) {
                return {
                    status: 'pending',
                    reason: `rewards应用专属搜索奖励有 ${unlocked.length} 项已解锁未完成：${unlocked.map(task => task.title).join('、')}`
                }
            }
            const past = incomplete.filter(task => task.status === 'pastUnconfirmed')
            if (past.length) {
                return {
                    status: 'deferred',
                    reason: `rewards应用专属搜索奖励往期项网页仍锁定，需在桌面应用确认：${past.map(task => task.title).join('、')}`
                }
            }
            if (incomplete.some(task => task.id.endsWith(':setup'))) {
                return { status: 'deferred', reason: 'rewards应用专属搜索奖励需先安装桌面奖励应用' }
            }
            if (!incomplete.length) return { status: 'complete', reason: 'rewards应用专属搜索奖励本次活动已全部完成' }
            return {
                status: 'complete',
                reason: `rewards应用专属搜索奖励今日已解锁项已完成，剩余 ${incomplete.length} 项待后续解锁`
            }
        } catch (error) {
            return {
                status: 'unknown',
                reason: `rewards应用专属搜索奖励复核失败 | ${error instanceof Error ? error.message : String(error)}`
            }
        }
    }
}
