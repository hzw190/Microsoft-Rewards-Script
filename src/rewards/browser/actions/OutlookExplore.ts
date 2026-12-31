import { activityFailure, activityResult } from '../../shared/ActivityResult'
import { browserTimeout } from '../../../browser/BrowserTiming'
import { BrowserTaskPage } from '../../../browser/BrowserTaskPage'
import type { Frame, Page } from 'patchright'

import { BaseActivity } from '../../shared/activities/BaseActivity'
import { browserTaskPass } from '../BrowserTaskPass'
import { BrowserRewardNavigator } from './BrowserRewardNavigator'
import type { PunchCardCheck } from '../../shared/parsers/PunchCardStatus'

const LOG_TAG = 'OUTLOOK-EXPLORE'
const OUTLOOK_MAIL_URL = 'https://outlook.live.com/mail/'
const REWARDS_BUTTON = '#owaRewardsBtn_container'
const EXPLORE_SECTION = '#exploreonoutlook'
const MAX_CARDS = 12

interface OutlookExploreCard {
    href: string
    title: string
    complete: boolean
}

interface OutlookExploreState {
    found: boolean
    earned: number | null
    max: number | null
    cards: OutlookExploreCard[]
}

// Outlook 网页版右侧「积分商城」面板里的 Explore on Outlook（在 Outlook 中探索）任务：
// 面板是 rewards.bing.com 的 partnerId=OutlookOwa 浮层，每个 10 分卡片点一次即到账。
// 只能从 Outlook 页面点击积分商城按钮打开（直接访问 /flyout 会落到登录页）。
export class OutlookExplore extends BaseActivity {
    private readonly navigator = new BrowserRewardNavigator(this.bot)

    async run(): Promise<void> {
        const sourcePage = browserTaskPass.getStore()?.page ?? this.navigator.getActivePage()
        if (!sourcePage || sourcePage.isClosed()) {
            this.bot.logger.warn(this.bot.isMobile, LOG_TAG, '在 Outlook 中探索任务未确认：浏览器页面不可用')
            return
        }

        let task: BrowserTaskPage | undefined
        try {
            task = await BrowserTaskPage.create(sourcePage)
            const page = task.page
            const frame = await this.openExplore(page)
            const initial = await this.readStateSettled(frame)
            if (!initial.found) {
                this.bot.logger.info(this.bot.isMobile, LOG_TAG, '当前没有在 Outlook 中探索的任务')
                this.bot.recordActivity('outlook-explore', activityResult('skipped', 'offer-not-present'))
                return
            }
            const max = initial.max ?? 0
            const earnedBefore = initial.earned ?? 0
            if (max <= 0) {
                this.bot.logger.info(this.bot.isMobile, LOG_TAG, '在 Outlook 中探索任务没有待办')
                this.bot.recordActivity('outlook-explore', activityResult('skipped', 'no-points'))
                return
            }
            if (earnedBefore >= max) {
                this.bot.logger.info(
                    this.bot.isMobile,
                    LOG_TAG,
                    `在 Outlook 中探索任务今日已完成，跳过 | 进度=${earnedBefore}/${max}`
                )
                this.bot.recordActivity('outlook-explore', activityResult('skipped', 'already-complete'))
                return
            }

            this.bot.logger.info(
                this.bot.isMobile,
                LOG_TAG,
                `开始处理在 Outlook 中探索任务 | 进度=${earnedBefore}/${max}`
            )
            const attempted = new Set<string>()
            let clicks = 0
            for (let guard = 0; guard < MAX_CARDS; guard++) {
                this.bot.signal.throwIfAborted()
                const state = await this.readState(frame)
                const earned = state.earned ?? 0
                const total = state.max ?? max
                if (earned >= total) break
                const index = state.cards.findIndex(card => !card.complete && card.href && !attempted.has(card.href))
                if (index < 0) break
                const card = state.cards[index]!
                attempted.add(card.href)
                this.bot.logger.debug(
                    this.bot.isMobile,
                    LOG_TAG,
                    `点击在 Outlook 中探索任务卡片 | title=${JSON.stringify(card.title)} | 进度=${earned}/${total}`
                )
                await this.clickCard(page, frame, index)
                clicks++
                const advanced = await this.waitForProgress(frame, earned, total)
                if (!advanced) {
                    this.bot.logger.warn(
                        this.bot.isMobile,
                        LOG_TAG,
                        `在 Outlook 中探索任务卡片未确认积分到账 | title=${JSON.stringify(card.title)} | 进度=${earned}/${total}`
                    )
                }
            }

            const finalState = await this.readState(frame)
            const finalEarned = finalState.earned ?? 0
            const finalMax = finalState.max ?? max
            if (finalMax > 0 && finalEarned >= finalMax) {
                const gained = Math.max(0, finalEarned - earnedBefore)
                this.bot.logger.success(
                    this.bot.isMobile,
                    LOG_TAG,
                    `在 Outlook 中探索任务已完成 | 进度=${finalEarned}/${finalMax} | 本次点击=${clicks} | 积分=${gained}`
                )
                this.bot.recordActivity(
                    'outlook-explore',
                    activityResult('confirmed', 'tasks-complete', undefined, gained)
                )
                return
            }
            this.bot.logger.warn(
                this.bot.isMobile,
                LOG_TAG,
                `在 Outlook 中探索任务未确认完成 | 进度=${finalEarned}/${finalMax} | 本次点击=${clicks}`
            )
            this.bot.recordActivity('outlook-explore', activityResult('unconfirmed', 'offer-not-confirmed'))
        } catch (error) {
            this.bot.signal.throwIfAborted()
            this.bot.logger.warn(
                this.bot.isMobile,
                LOG_TAG,
                `在 Outlook 中探索任务无法开始 | ${error instanceof Error ? error.message : String(error)}`
            )
            this.bot.recordActivity('outlook-explore', activityFailure(error))
        } finally {
            await task?.close()
        }
    }

    // 供 AUTORUN-VERIFY 使用：只读打开 Outlook 积分商城面板，核对 Explore on Outlook 进度
    async verify(): Promise<PunchCardCheck> {
        if (this.bot.isMobile) {
            return { status: 'notApplicable', reason: '在 Outlook 中探索任务仅在桌面端复核' }
        }
        const sourcePage = browserTaskPass.getStore()?.page ?? this.navigator.getActivePage()
        if (!sourcePage || sourcePage.isClosed()) {
            return { status: 'unknown', reason: '在 Outlook 中探索任务复核需要有效的桌面浏览器会话' }
        }
        let task: BrowserTaskPage | undefined
        try {
            task = await BrowserTaskPage.create(sourcePage)
            const frame = await this.openExplore(task.page)
            const state = await this.readStateSettled(frame)
            if (!state.found) {
                return { status: 'notApplicable', reason: '当前没有在 Outlook 中探索的任务' }
            }
            const earned = state.earned ?? 0
            const max = state.max ?? 0
            if (max <= 0) {
                return { status: 'notApplicable', reason: '在 Outlook 中探索任务当前没有可赚取积分' }
            }
            if (earned >= max) {
                return { status: 'complete', reason: `在 Outlook 中探索任务已核实：${earned}/${max}` }
            }
            const pending = state.cards.filter(card => !card.complete).length
            return {
                status: 'pending',
                reason: `在 Outlook 中探索任务未完成：${earned}/${max}${pending ? `（剩余 ${pending} 张卡片）` : ''}`
            }
        } catch (error) {
            return {
                status: 'unknown',
                reason: `在 Outlook 中探索任务复核失败：${error instanceof Error ? error.message : String(error)}`
            }
        } finally {
            await task?.close()
        }
    }

    private async openExplore(page: Page): Promise<Frame> {
        let lastError: unknown
        for (let attempt = 1; attempt <= 3; attempt++) {
            this.bot.signal.throwIfAborted()
            if (page.isClosed()) break
            try {
                await this.loadOutlook(page)
                const button = page.locator(REWARDS_BUTTON)
                await button.waitFor({ state: 'visible', timeout: browserTimeout(this.bot, 'navigation') })
                if ((await button.getAttribute('aria-expanded')) !== 'true') {
                    await button.click({ timeout: browserTimeout(this.bot, 'action') })
                }
                return await this.waitForWidget(page)
            } catch (error) {
                lastError = error
                if (page.isClosed() || attempt === 3) break
                this.bot.logger.debug(
                    this.bot.isMobile,
                    LOG_TAG,
                    `Outlook 积分商城面板加载失败，重新加载重试 | ${error instanceof Error ? error.message : String(error)}`
                )
                await this.bot.utils.wait(1500)
            }
        }
        throw lastError instanceof Error ? lastError : new Error('Outlook 页面已关闭')
    }

    private async loadOutlook(page: Page): Promise<void> {
        await page.goto(OUTLOOK_MAIL_URL, {
            waitUntil: 'domcontentloaded',
            timeout: browserTimeout(this.bot, 'navigation')
        })
        if (/login\.(?:live|microsoftonline)\.com/i.test(page.url())) {
            throw new Error('Outlook 网页会话未登录')
        }
    }

    private async waitForWidget(page: Page): Promise<Frame> {
        const deadline = Date.now() + Math.min(browserTimeout(this.bot, 'navigation'), 30000)
        let lastFrame: Frame | undefined
        while (Date.now() < deadline) {
            this.bot.signal.throwIfAborted()
            for (const candidate of page.frames()) {
                const url = candidate.url()
                if (/\/naa\/signin\b/i.test(url)) {
                    const failed = await candidate
                        .evaluate(() =>
                            /couldn['’]t sign you in|unable to sign|refresh and try again|无法登录|無法登入|登录失败/i.test(
                                document.body?.innerText || ''
                            )
                        )
                        .catch(() => false)
                    if (failed) throw new Error('Outlook 积分商城登录失败')
                    continue
                }
                if (!/partnerId=OutlookOwa/i.test(url) || !/\/flyout\b/i.test(url)) continue
                lastFrame = candidate
                const ready = await candidate
                    .evaluate(() => Boolean(document.querySelector('section[id]')))
                    .catch(() => false)
                if (ready) return candidate
            }
            await this.bot.utils.wait(1000)
        }
        throw new Error(lastFrame ? 'Outlook 积分商城面板未完成加载' : '未找到 Outlook 积分商城面板')
    }

    private async readStateSettled(frame: Frame): Promise<OutlookExploreState> {
        let state = await this.readState(frame)
        for (let attempt = 0; attempt < 6 && !state.found; attempt++) {
            this.bot.signal.throwIfAborted()
            await this.bot.utils.wait(1000)
            state = await this.readState(frame)
        }
        return state
    }

    private async readState(frame: Frame): Promise<OutlookExploreState> {
        return await frame.evaluate(selector => {
            const section = document.querySelector(selector)
            if (!section) return { found: false, earned: null, max: null, cards: [] }
            const text = (section.textContent ?? '').replace(/\s+/g, ' ').trim()
            const progress = /(\d+)\s*\/\s*(\d+)/.exec(text)
            const cards = [...section.querySelectorAll('a[href]')].map(anchor => {
                const cardText = (anchor.textContent ?? '').replace(/\s+/g, ' ').trim()
                const title = (anchor.querySelector('p')?.textContent ?? cardText).trim()
                const complete =
                    Boolean(anchor.querySelector('[class*="statusSuccess"]')) ||
                    /\bCompleted\b|已完成|已领取/.test(cardText)
                return { href: anchor.getAttribute('href') ?? '', title, complete }
            })
            return {
                found: true,
                earned: progress ? Number(progress[1]) : null,
                max: progress ? Number(progress[2]) : null,
                cards
            }
        }, EXPLORE_SECTION)
    }

    private async clickCard(page: Page, frame: Frame, index: number): Promise<void> {
        const card = frame.locator(`${EXPLORE_SECTION} a[href]`).nth(index)
        const timeout = browserTimeout(this.bot, 'action')
        await card.scrollIntoViewIfNeeded({ timeout }).catch(() => undefined)
        await this.dismissOverlay(page)
        const context = page.context()
        const known = new Set(context.pages())
        const popupPromise = context
            .waitForEvent('page', {
                timeout: Math.min(timeout, 10000),
                predicate: candidate => !known.has(candidate)
            })
            .catch(() => null)
        try {
            let clicked = false
            for (let attempt = 1; attempt <= 3 && !clicked; attempt++) {
                this.bot.signal.throwIfAborted()
                if (attempt <= 2) {
                    try {
                        await card.click({ timeout })
                        clicked = true
                    } catch {
                        this.bot.signal.throwIfAborted()
                        await this.dismissOverlay(page)
                    }
                    continue
                }
                // 前两次点击都被拦截时，兜底直接触发 DOM click
                await this.dismissOverlay(page)
                await card.evaluate(element => (element as HTMLElement).click())
                clicked = true
            }
        } finally {
            const popup = await popupPromise
            if (popup && !popup.isClosed()) {
                await popup
                    .waitForLoadState('domcontentloaded', { timeout: browserTimeout(this.bot, 'optional') })
                    .catch(() => undefined)
                await popup.close().catch(() => undefined)
            }
        }
    }

    private async dismissOverlay(page: Page): Promise<void> {
        try {
            if (await page.locator('.ms-Overlay').first().count()) {
                await page.keyboard.press('Escape')
                await this.bot.utils.wait(500)
            }
        } catch {
            // Ignore
        }
    }

    private async waitForProgress(frame: Frame, before: number, total: number): Promise<boolean> {
        const deadline = Date.now() + Math.min(browserTimeout(this.bot, 'navigation'), 20000)
        while (Date.now() < deadline) {
            this.bot.signal.throwIfAborted()
            await this.bot.utils.wait(1000)
            const state = await this.readState(frame)
            const earned = state.earned ?? before
            if (earned > before || earned >= (state.max ?? total)) return true
        }
        return false
    }
}
