import { OfferVerifier, type OfferReport } from '../../shared/OfferVerifier'
import { activityFailure, activityResult } from '../../shared/ActivityResult'
import { browserTimeout } from '../../../browser/BrowserTiming'
import { BrowserTaskPage } from '../../../browser/BrowserTaskPage'
import type { Page } from 'patchright'

import { URLs } from '../../../constants/urls'
import { BaseActivity } from '../../shared/activities/BaseActivity'
import { isSkippedOffer } from '../../shared/PromotionEligibility'
import { runTaskWithDelay } from '../../shared/TaskPacing'
import { browserOfferKey, browserTaskPass } from '../BrowserTaskPass'
import {
    PUNCHCARD_LINKS,
    readPunchCardParents,
    readPunchCardPage,
    type RenderedPunchCard,
    type RenderedPunchCardStep
} from '../parsers/PunchCardPageParser'
import { BrowserRewardNavigator } from './BrowserRewardNavigator'
import { observePunchCard } from '../../shared/PunchCardProgress'
import type { PunchCardCheck } from '../../shared/parsers/PunchCardStatus'
import { isDesktopRewardsWeeklyQuest } from '../../shared/parsers/DesktopRewardsQuestStatus'

export class BrowserPunchCards extends BaseActivity {
    private readonly navigator = new BrowserRewardNavigator(this.bot)

    async run(): Promise<void> {
        const sourcePage = browserTaskPass.getStore()?.page ?? this.navigator.getActivePage()
        if (!sourcePage || sourcePage.isClosed()) {
            this.bot.recordActivity('punchcards', activityResult('unconfirmed', 'browser-unavailable'))
            this.bot.logger.warn(this.bot.isMobile, 'PUNCHCARD-BROWSER', '浏览器页面不可用')
            return
        }

        let task: BrowserTaskPage | undefined
        try {
            await this.navigator.openEarn(sourcePage)
            const observedParents = await readPunchCardParents(sourcePage)
            for (const parent of observedParents) observePunchCard(this.bot, parent)
            const parents = observedParents.filter(
                parent =>
                    !parent.complete &&
                    !isSkippedOffer(parent.offerId, parent.destination) &&
                    // 桌面 Rewards 应用专属周任务网页带锁，自动上报无法完成，交给提醒流程
                    !isDesktopRewardsWeeklyQuest(parent.offerId) &&
                    (!this.bot.config.skipNonPointTasks || parent.pointProgressMax > 0)
            )
            if (!parents.length) {
                this.bot.logger.debug(this.bot.isMobile, 'PUNCHCARD-BROWSER', 'No eligible incomplete punchcards')
                return
            }

            this.bot.logger.info(this.bot.isMobile, 'PUNCHCARD-BROWSER', `Found ${parents.length} 个未完成打卡`)

            task = await BrowserTaskPage.createRewards(sourcePage)
            for (const parent of parents) {
                try {
                    await this.solveParent(task.page, parent)
                } catch (error) {
                    this.bot.recordActivity('punchcard', activityFailure(error, parent.offerId))
                    this.bot.signal.throwIfAborted()
                    this.bot.logger.error(
                        this.bot.isMobile,
                        'PUNCHCARD-BROWSER',
                        `打卡任务失败 | offerId=${parent.offerId} | ${String(error)}`
                    )
                }
            }
        } catch (error) {
            this.bot.recordActivity('punchcards', activityFailure(error))
            this.bot.signal.throwIfAborted()
            this.bot.logger.error(this.bot.isMobile, 'PUNCHCARD-BROWSER', `浏览器打卡失败 | ${String(error)}`)
        } finally {
            await task?.close()
        }
    }

    private async solveParent(page: Page, parent: RenderedPunchCard): Promise<void> {
        await this.navigator.openEarn(page)
        const link = await this.navigator.findControl(
            page,
            {
                destination: parent.destination,
                offerId: parent.offerId,
                title: parent.title
            },
            PUNCHCARD_LINKS
        )
        if (!link) {
            this.bot.recordActivity(
                'punchcard',
                activityResult('unconfirmed', 'rendered-control-not-found', parent.offerId)
            )
            this.bot.logger.warn(
                this.bot.isMobile,
                'PUNCHCARD-BROWSER',
                `打卡卡片在打开前消失 | offerId=${parent.offerId}`
            )
            return
        }

        const opened = await this.navigator.click(page, link)
        try {
            await this.solveChildren(opened.page, parent)
        } finally {
            await opened.close()
        }

        const newBalance = await this.bot.rewards.getCurrentPoints()
        this.bot.logger.debug(
            this.bot.isMobile,
            'PUNCHCARD-BROWSER',
            `Quest processed | offerId=${parent.offerId} | 现余额=${newBalance}`
        )
    }

    private async readQuest(page: Page, parent: RenderedPunchCard, refresh = false) {
        await page.bringToFront()
        const questUrl = URLs.rewards.quest(parent.offerId)
        if (refresh || page.url().split(/[?#]/)[0] !== questUrl) {
            const response = await page.goto(questUrl, {
                waitUntil: 'domcontentloaded',
                timeout: browserTimeout(this.bot, 'navigation')
            })
            if (!response?.ok()) throw new Error(`Quest returned status ${response?.status() ?? 'unknown'}`)
        }
        await this.bot.browser.utils.dismissMessages(page)
        await page.locator('main').waitFor({ state: 'attached', timeout: browserTimeout(this.bot) })
        await page.waitForFunction(
            () => {
                const main = document.querySelector('main')
                return (
                    Boolean(
                        main?.querySelector('h3') ||
                        [...(main?.querySelectorAll('p') ?? [])].some(element =>
                            /\d+\s*\/\s*\d+\s+tasks?/i.test(element.textContent ?? '')
                        )
                    ) &&
                    ![...(main?.querySelectorAll('.animate-pulse, [aria-busy="true"]') ?? [])].some(
                        element => element.getClientRects().length > 0
                    )
                )
            },
            undefined,
            { timeout: browserTimeout(this.bot, 'navigation'), polling: 250 }
        )
        const state = await readPunchCardPage(page)
        try {
            this.bot.pageParser.snapshotQuestPage(await page.content(), parent)
        } catch (error) {
            this.bot.logger.debug(
                this.bot.isMobile,
                'PUNCHCARD-BROWSER',
                `Quest metadata unavailable | ${String(error)}`
            )
        }
        observePunchCard(
            this.bot,
            { ...parent, completedSteps: state.completed, totalSteps: state.total ?? parent.totalSteps },
            state.steps.map(step => ({ complete: step.complete, locked: step.disabled }))
        )
        return state
    }

    private async crossDayBlocks(page: Page): Promise<string | null> {
        try {
            const details = this.bot.pageParser.snapshotQuestDetails(await page.content())
            if (details.check.status !== 'deferred') return null
            return details.rows
                .filter(row => !row.complete && row.days && row.days.current < row.days.total)
                .map(row => `${row.title}=${row.days!.current}/${row.days!.total}天`)
                .join('；')
        } catch {
            return null
        }
    }

    // 供 AUTORUN-VERIFY 使用：不执行任务，只逐卡读详情页汇总完成状态
    async verify(): Promise<PunchCardCheck> {
        const sourcePage = browserTaskPass.getStore()?.page ?? this.navigator.getActivePage()
        if (!sourcePage || sourcePage.isClosed()) {
            return { status: 'unknown', reason: '打卡复核需要有效的浏览器会话' }
        }
        try {
            await this.navigator.openEarn(sourcePage)
            const parents = await readPunchCardParents(sourcePage)
            if (!parents.length) {
                return { status: 'unknown', reason: '打卡列表未能完整读取，不能把空解析结果当成无任务' }
            }
            const eligible = parents.filter(
                parent =>
                    !isDesktopRewardsWeeklyQuest(parent.offerId) &&
                    (!this.bot.config.skipNonPointTasks || parent.pointProgressMax > 0)
            )
            if (!eligible.length && parents.some(parent => isDesktopRewardsWeeklyQuest(parent.offerId))) {
                return {
                    status: 'deferred',
                    reason: '桌面 Rewards 应用专属每周任务由独立提醒流程检测，需要在桌面应用手动完成'
                }
            }
            if (!eligible.length) return { status: 'notApplicable', reason: '当前列表没有符合配置的积分打卡活动' }

            const checks: PunchCardCheck[] = []
            for (const parent of eligible) {
                try {
                    const html = await this.bot.mode.data.getPageHtml?.(
                        URLs.rewards.quest(parent.offerId),
                        `/earn/quest/${parent.offerId}`
                    )
                    const check = html
                        ? this.bot.pageParser.snapshotQuestDetails(html).check
                        : { status: 'unknown' as const, reason: '打卡详情页面读取失败' }
                    checks.push({ ...check, reason: `${parent.title || parent.offerId}：${check.reason}` })
                } catch {
                    checks.push({ status: 'unknown', reason: `${parent.title || parent.offerId}：打卡详情复核失败` })
                }
            }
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
                reason: `打卡复核失败 | ${error instanceof Error ? error.message : String(error)}`
            }
        }
    }

    private stepKey(child: RenderedPunchCardStep): string {
        return (
            child.offerId ??
            browserOfferKey({
                title: child.title,
                description: '',
                destinationUrl: child.destination
            })
        )
    }

    private async solveChildren(page: Page, parent: RenderedPunchCard): Promise<void> {
        const seen = new Set<string>()
        let state = await this.readQuest(page, parent)
        // 跨天任务无法靠当日重复上报完成，读到 deferred 就不再尝试
        const crossDay = await this.crossDayBlocks(page)
        if (crossDay) {
            this.bot.logger.info(
                this.bot.isMobile,
                'PUNCHCARD-BROWSER',
                `Quest requires multiple days | offerId=${parent.offerId} | ${crossDay} | 本次不再重复上报`
            )
            return
        }
        for (let pass = 0; pass < 30; pass++) {
            const progress = `${state.completed ?? '?'}/${state.total ?? '?'}`
            if (state.total && state.completed !== null && state.completed >= state.total) {
                this.bot.logger.info(
                    this.bot.isMobile,
                    'PUNCHCARD-BROWSER',
                    `打卡任务完成 | offerId=${parent.offerId} | progress=${progress}`
                )
                return
            }
            const child = state.steps.find(step => {
                const key = this.stepKey(step)
                return (
                    !step.complete &&
                    !step.disabled &&
                    !isSkippedOffer(step.offerId, step.destination) &&
                    !seen.has(key) &&
                    !this.bot.attemptedPunchcardChildren.has(`${parent.offerId}:${key}`)
                )
            })
            if (!child) {
                this.bot.logger.info(
                    this.bot.isMobile,
                    'PUNCHCARD-BROWSER',
                    `没有更多可执行步骤 | offerId=${parent.offerId} | progress=${progress}` +
                        ` | lockedOrDisabled=${state.steps.filter(step => !step.complete && step.disabled).length}` +
                        ' |，剩余步骤将在下次运行时检查'
                )
                return
            }

            const key = this.stepKey(child)
            seen.add(key)
            if (this.isClaimChild(child) && !this.bot.config.autoClaimPunchcardRewards) {
                this.bot.logger.info(
                    this.bot.isMobile,
                    'PUNCHCARD-BROWSER',
                    `奖励已可手动兑换 | quest=${parent.offerId} | step="${child.title}"`
                )
                continue
            }
            const control = await this.navigator.uniqueVisible(
                page.locator('main').getByRole(child.role, { name: child.controlName, exact: true }),
                `punchcard step "${child.title}"`
            )
            if (!control) {
                this.bot.recordActivity(
                    'punchcard-child',
                    activityResult('unconfirmed', 'rendered-control-not-found', key)
                )
                continue
            }

            const before = state.completed
            const verifier = new OfferVerifier(this.bot, child.offerId ?? key)
            if (await verifier.capture()) {
                this.bot.recordActivity(
                    'punchcard-child',
                    activityResult('skipped', 'already-complete', child.offerId ?? key)
                )
                continue
            }
            const confirmed = () =>
                (before !== null && state.completed !== null && state.completed > before) ||
                state.steps.some(step => this.stepKey(step) === key && step.complete)
            const result = await runTaskWithDelay(
                this.bot,
                async () => {
                    let report: OfferReport | undefined
                    this.bot.attemptedPunchcardChildren.add(`${parent.offerId}:${key}`)
                    try {
                        const clicked = await this.navigator.click(page, control, child.offerId ?? undefined)
                        report = clicked.activityReport ?? undefined
                        await clicked.close()
                    } catch (error) {
                        this.bot.signal.throwIfAborted()
                        this.bot.logger.warn(
                            this.bot.isMobile,
                            'PUNCHCARD-BROWSER',
                            `步骤点击失败，刷新状态 | step="${child.title}" | ${String(error)}`
                        )
                    }

                    state = await this.readQuest(page, parent, true)
                    for (let check = 0; check < 2 && !confirmed(); check++) {
                        await this.bot.utils.wait(1500)
                        state = await this.readQuest(page, parent, true)
                    }
                    return verifier.verify(
                        activityResult(
                            confirmed() ? 'confirmed' : 'unconfirmed',
                            confirmed() ? 'step-complete' : 'step-incomplete',
                            child.offerId ?? key
                        ),
                        report
                    )
                },
                'punchcard-child'
            )
            this.bot.recordActivity('punchcard-child', result)
            this.bot.logger.debug(
                this.bot.isMobile,
                'PUNCHCARD-BROWSER',
                `Step ${confirmed() ? 'confirmed' : 'completion not yet confirmed'} | quest=${parent.offerId}` +
                    ` | step="${child.title}" | progress=${state.completed ?? '?'}/${state.total ?? '?'}` +
                    ` | pointsGained=${result.pointsKnown ? result.pointsGained : 'unknown'}`
            )
        }
        this.bot.logger.warn(this.bot.isMobile, 'PUNCHCARD-BROWSER', `达到步骤上限，停止 | offerId=${parent.offerId}`)
    }

    private isClaimChild(child: RenderedPunchCardStep): boolean {
        return /\/redeem(?:\/|\?|$)/i.test(child.destination) || /^(claim|redeem)\b/i.test(child.controlName)
    }
}
