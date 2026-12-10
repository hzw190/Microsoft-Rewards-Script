import { getMorePromotions } from '../Promotion'
import { isEligiblePromotion, isPromotionComplete } from '../PromotionEligibility'
import { BaseActivity } from './BaseActivity'
import type { BasePromotion, RewardsState } from '../../types/RewardsState'
import type { ParsedOffer } from '../parsers/RewardsPageParser'
import { PromotionRunner } from './PromotionRunner'

// 网页发现出来的卡片需要映射成统一的 promotion 结构才能走同一条执行链
function webOfferToPromotion(offer: ParsedOffer, data: RewardsState): BasePromotion {
    const existing = getMorePromotions(data.dashboard).find(item => item.offerId === offer.offerId)
    return {
        name: existing?.name ?? offer.offerId,
        offerId: offer.offerId,
        title: offer.title,
        description: offer.description,
        destinationUrl: offer.destination,
        promotionType: 'urlreward',
        promotionSubtype: offer.promotionSubtype ?? '',
        attributes: { promotional: 'False' },
        complete: offer.isCompleted,
        priority: 1,
        isHidden: false,
        pointProgress: offer.isCompleted ? offer.points : 0,
        pointProgressMax: offer.points,
        activityProgress: 0,
        activityProgressMax: 1,
        exclusiveLockedFeatureStatus: offer.isLocked ? 'locked' : 'unlocked',
        hash: offer.hash ?? undefined,
        activityType: offer.activityType
    }
}

export class MorePromotions extends BaseActivity {
    async run(data: RewardsState): Promise<void> {
        const partial = this.bot.mode.data.isPartialDashboard?.() ?? false
        const incompleteList = partial || !Array.isArray(data.dashboard.morePromotions)
        let webPromotions: BasePromotion[] | undefined
        let webUncertain: boolean

        try {
            const page = await this.bot.mode.data.getMoreActivitiesPage?.()
            if (!page) {
                webUncertain = true
            } else {
                const web = page.check
                if (web.status === 'notApplicable') {
                    this.bot.logger.info(
                        this.bot.isMobile,
                        'MORE-PROMOTIONS',
                        `更多推广 / UrlReward 当前无积分任务，跳过非积分推广 | ${web.reason} | 本次新增=0`
                    )
                    return
                }
                if (web.status === 'complete') {
                    this.bot.logger.info(
                        this.bot.isMobile,
                        'MORE-PROMOTIONS',
                        '更多推广 / UrlReward 今日已完成，跳过重复执行 | 本次新增=0'
                    )
                    return
                }
                if (web.status === 'pending') {
                    // 只投影真实积分卡片；旧 flyout 可能整体缺失，或残留其它地区的过期 offer
                    webPromotions = page.offers.map(offer => webOfferToPromotion(offer, data))
                }
                webUncertain = web.status === 'unknown'
            }
        } catch {
            webUncertain = true
            this.bot.logger.warn(
                this.bot.isMobile,
                'MORE-PROMOTIONS',
                '更多推广网页核实暂不可用，将处理已读取到的待办，不宣告整组完成'
            )
        }

        const promotions = webPromotions ?? getMorePromotions(data.dashboard)
        const pending = promotions.filter(promotion =>
            isEligiblePromotion(promotion, this.bot.config.skipNonPointTasks)
        )

        if (!pending.length) {
            if (incompleteList || webPromotions || webUncertain) {
                this.bot.logger.warn(
                    this.bot.isMobile,
                    'MORE-PROMOTIONS',
                    '列表缺失或仅为部分列表，未发现可执行待办；不能确认更多推广全部完成，仍需网页复核'
                )
                return
            }
            this.bot.logger.info(this.bot.isMobile, 'MORE-PROMOTIONS', '所有"更多推广"项目已完成')
            return
        }

        this.bot.logger.info(
            this.bot.isMobile,
            'MORE-PROMOTIONS',
            `开始解决"更多推广"项目 | remaining=${pending.length}`
        )
        await new PromotionRunner(this.bot).run(pending, 'more-promotions')

        // 事后复核：网页路径按组复核，其余按 offer 逐项复核
        try {
            if (webPromotions) {
                const web = await this.bot.mode.data.getMoreActivitiesStatus?.()
                if (web && web.status !== 'complete') {
                    this.bot.logger.warn(this.bot.isMobile, 'MORE-PROMOTIONS', `更多活动复核尚未完成 | ${web.reason}`)
                }
                return
            }
            const latest = await this.bot.rewards.getTaskData()
            const completed = pending.filter(offer => {
                const found = getMorePromotions(latest.dashboard).find(item => item.offerId === offer.offerId)
                return !found || isPromotionComplete(found)
            }).length
            const remaining = pending.length - completed
            const message = `更多活动复核 | 本轮待办=${pending.length} | 已确认完成=${completed} | 未确认完成=${remaining}`
            if (remaining) this.bot.logger.warn(this.bot.isMobile, 'MORE-PROMOTIONS', message)
            else this.bot.logger.success(this.bot.isMobile, 'MORE-PROMOTIONS', message)
        } catch (error) {
            this.bot.logger.warn(
                this.bot.isMobile,
                'MORE-PROMOTIONS',
                `更多活动复核失败 | ${error instanceof Error ? error.message : String(error)}`
            )
        }
    }
}
