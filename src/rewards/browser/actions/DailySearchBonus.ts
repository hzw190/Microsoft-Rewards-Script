import { activityFailure, activityResult } from '../../shared/ActivityResult'
import { observeActivityBalance } from '../../shared/ActivityBalance'
import { BaseActivity } from '../../shared/activities/BaseActivity'
import type { ActivityResult } from '../../shared/ActivityResult'
import { DailySearchBonusClient } from '../search/DailySearchBonusClient'

const LOG_TAG = 'DAILY-SEARCH-BONUS'
const VERIFY_DELAYS_MS = [0, 2000, 8000]

function finiteNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function withBalances(result: ActivityResult, before: number | null, after: number | null): ActivityResult {
    return { ...result, balanceBefore: before, balanceAfter: after }
}

export class DailySearchBonus extends BaseActivity {
    async run(): Promise<ActivityResult> {
        let result: ActivityResult
        try {
            this.bot.signal.throwIfAborted()
            result = await this.execute()
        } catch (error) {
            this.bot.signal.throwIfAborted()
            this.bot.logger.warn(
                false,
                LOG_TAG,
                `壁纸应用专属搜索奖励检查失败 | 信息=${error instanceof Error ? error.message : String(error)}`
            )
            result = { ...activityFailure(error), status: 'unconfirmed' }
        }
        this.bot.recordActivity('daily-search-bonus', result)
        return result
    }

    private async execute(): Promise<ActivityResult> {
        if (this.bot.isMobile) return activityResult('skipped', 'mobile-not-applicable')
        const page = this.bot.activePage
        if (!page || page.isClosed()) {
            this.bot.logger.warn(false, LOG_TAG, '壁纸应用专属搜索奖励未确认：桌面浏览器页面不可用')
            return {
                ...activityResult('unconfirmed', 'page-unavailable'),
                message: '桌面浏览器页面不可用，无法检查壁纸应用专属搜索奖励'
            }
        }
        const client = new DailySearchBonusClient(this.bot)
        const before = await client.getUserInfo(page)
        const max = finiteNumber(before.firstSearchBonusPointsMax)
        const earnedBefore = finiteNumber(before.firstSearchBonusPointsEarned) ?? 0
        const balanceBefore = finiteNumber(before.balance)
        this.observeBalance(balanceBefore)
        this.bot.logger.debug(
            false,
            LOG_TAG,
            `Rewards Widget 用户信息 | 首次搜索奖励=${earnedBefore}/${max ?? 'unknown'}` +
                ` | 每日搜索=${finiteNumber(before.dailySearchPointsEarned) ?? 'unknown'}/${finiteNumber(before.dailySearchPointsMax) ?? 'unknown'}` +
                ` | 余额=${balanceBefore ?? 'unknown'}`
        )

        if (max === null || max <= 0) {
            this.bot.logger.info(false, LOG_TAG, '当前账户没有壁纸应用专属搜索奖励（壁纸 Widget）')
            return withBalances(activityResult('skipped', 'offer-not-present'), balanceBefore, balanceBefore)
        }
        if (earnedBefore >= max) {
            this.bot.logger.info(false, LOG_TAG, `壁纸应用专属搜索奖励已领取，跳过 | 进度=${earnedBefore}/${max}`)
            return withBalances(activityResult('skipped', 'already-complete'), balanceBefore, balanceBefore)
        }

        this.bot.logger.info(
            false,
            LOG_TAG,
            `开始领取壁纸应用专属搜索奖励（壁纸 Widget） | 进度=${earnedBefore}/${max}`
        )
        const report = await client.reportSearchActivity(page, true)
        const outcome = typeof report.outcome === 'string' ? report.outcome : 'Unknown'
        const returnedPoints = finiteNumber(report.returnedPoints)
        this.bot.logger.info(
            false,
            LOG_TAG,
            `壁纸应用专属搜索奖励上报结果 | outcome=${outcome} | returnedPoints=${returnedPoints ?? 'unknown'}`
        )

        let earnedAfter = earnedBefore
        let maxAfter = max
        let balanceAfter = balanceBefore
        for (const delay of VERIFY_DELAYS_MS) {
            if (delay > 0) await this.bot.utils.wait(delay)
            this.bot.signal.throwIfAborted()
            const after = await client.getUserInfo(page)
            maxAfter = finiteNumber(after.firstSearchBonusPointsMax) ?? maxAfter
            earnedAfter = finiteNumber(after.firstSearchBonusPointsEarned) ?? earnedAfter
            balanceAfter = finiteNumber(after.balance) ?? balanceAfter
            this.observeBalance(balanceAfter)
            if (earnedAfter >= maxAfter) break
            if (outcome === 'Confirmed' && returnedPoints !== null && returnedPoints > 0) break
        }

        const credited = Math.max(
            returnedPoints !== null && returnedPoints > 0 ? returnedPoints : 0,
            earnedAfter - earnedBefore
        )
        const verified =
            earnedAfter >= maxAfter || (outcome === 'Confirmed' && returnedPoints !== null && returnedPoints > 0)
        if (verified) {
            this.bot.logger.success(
                false,
                LOG_TAG,
                `壁纸应用专属搜索奖励已到账 | 进度=${earnedAfter}/${maxAfter} | 到账=${credited}` +
                    ` | 余额=${balanceAfter ?? 'unknown'} | outcome=${outcome}`
            )
            return {
                ...activityResult('confirmed', 'bonus-credited', undefined, credited),
                pointsKnown: true,
                balanceBefore,
                balanceAfter
            }
        }

        this.bot.logger.warn(
            false,
            LOG_TAG,
            `壁纸应用专属搜索奖励未到账 | outcome=${outcome} | returnedPoints=${returnedPoints ?? 'unknown'}` +
                ` | 进度=${earnedAfter}/${maxAfter} | 余额=${balanceAfter ?? 'unknown'}`
        )
        return withBalances(activityResult('unconfirmed', 'bonus-not-confirmed'), balanceBefore, balanceAfter)
    }

    private observeBalance(balance: number | null): void {
        if (balance === null) return
        observeActivityBalance(balance)
        this.bot.userData.currentPoints = balance
    }
}
