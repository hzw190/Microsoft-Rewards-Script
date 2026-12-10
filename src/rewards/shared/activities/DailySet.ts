import { isEligiblePromotion, isPromotionComplete } from '../PromotionEligibility'
import { BaseActivity } from './BaseActivity'
import type { RewardsState } from '../../types/RewardsState'
import { PromotionRunner } from './PromotionRunner'

export class DailySet extends BaseActivity {
    async run(data: RewardsState): Promise<void> {
        const today = this.bot.utils.formatDate(Date.now(), this.bot.userData.timezone)
        const todayOffers = data.dashboard.dailySetPromotions[today]
        // 部分仪表板（flyout）或今日列表缺失时，用网页 streak 与卡片交叉校验
        const partial = this.bot.mode.data.isPartialDashboard?.() ?? false
        if (partial || !Array.isArray(todayOffers)) {
            const status = await this.bot.mode.data.getDailySetStatus?.().catch(() => undefined)
            if (status?.status === 'complete') {
                this.bot.logger.info(
                    this.bot.isMobile,
                    'DAILY-SET',
                    '每日任务（Daily Set）今日已完成，跳过重复执行 | 本次新增=0'
                )
                return
            }
            if (!status) {
                this.bot.logger.warn(
                    this.bot.isMobile,
                    'DAILY-SET',
                    '每日任务网页核实暂不可用，将处理已读取到的待办，不宣告整组完成'
                )
            }
        }

        const pending = todayOffers?.filter(item => isEligiblePromotion(item, this.bot.config.skipNonPointTasks)) ?? []

        if (!pending.length) {
            if (partial || !Array.isArray(todayOffers)) {
                this.bot.logger.warn(
                    this.bot.isMobile,
                    'DAILY-SET',
                    '每日任务列表缺失或仅为部分列表，未发现可执行待办；不能确认全部完成，仍需网页复核'
                )
            } else if (!todayOffers.length) {
                this.bot.logger.info(
                    this.bot.isMobile,
                    'DAILY-SET',
                    '完整接口明确返回今日无适用的每日任务（Daily Set）'
                )
            } else {
                this.bot.logger.info(this.bot.isMobile, 'DAILY-SET', '所有"每日任务（Daily Set）"项目已完成')
            }
            return
        }

        this.bot.logger.info(
            this.bot.isMobile,
            'DAILY-SET',
            `开始解决"每日任务（Daily Set）"项目 | remaining=${pending.length}`
        )
        await new PromotionRunner(this.bot).run(pending, 'daily-set')

        // 事后复核：重读任务数据，确认本轮待办是否真的完成
        try {
            const latest = await this.bot.rewards.getTaskData()
            const completed = pending.filter(offer => {
                const found = latest.dashboard.dailySetPromotions[today]?.find(item => item.offerId === offer.offerId)
                return !found || isPromotionComplete(found)
            }).length
            const remaining = pending.length - completed
            const message = `每日活动复核 | 本轮待办=${pending.length} | 已确认完成=${completed} | 未确认完成=${remaining}`
            if (remaining) this.bot.logger.warn(this.bot.isMobile, 'DAILY-SET', message)
            else this.bot.logger.success(this.bot.isMobile, 'DAILY-SET', message)
        } catch (error) {
            this.bot.logger.warn(
                this.bot.isMobile,
                'DAILY-SET',
                `每日活动复核失败，不能确认已完成 | ${error instanceof Error ? error.message : String(error)}`
            )
        }
    }
}
