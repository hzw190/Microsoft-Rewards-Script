import type { AppDashboardData } from './types/AppDashboardData'

export interface ReadToEarnProgress {
    offerId: string
    balance: number
    articles: number
    articleMax: number
    points: number
    pointMax: number
    complete: boolean
}

function count(value: unknown): number {
    if (value === undefined || value === null || value === '') return 0
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('阅读活动返回了无效的进度数据')
    return parsed
}

export function getReadToEarnProgress(data: AppDashboardData, offerId?: string): ReadToEarnProgress | null {
    if (data.code !== 0 || !data.response || !Array.isArray(data.response.promotions)) {
        throw new Error(`无法读取阅读活动状态 | code=${data.code ?? '缺失'}`)
    }
    const balance = data.response.balance
    if (!Number.isSafeInteger(balance) || balance < 0) throw new Error('阅读活动返回了无效的积分余额')
    const offers = data.response.promotions.filter(offer => offer.attributes?.type === 'msnreadearn')
    const offer = offerId
        ? offers.find(offer => offer.attributes.offerid === offerId)
        : (offers.find(offer => offer.attributes.complete?.toLowerCase() !== 'true') ?? offers[0])
    if (!offer) return null
    const attrs = offer.attributes
    if (!attrs.offerid) throw new Error('阅读活动缺少 offerid')
    const articles = count(attrs.activityprogress)
    const articleMax = count(attrs.activitymax)
    const points = count(attrs.pointprogress ?? attrs.progress)
    const pointMax = count(attrs.pointmax ?? attrs.max)
    return {
        offerId: attrs.offerid,
        balance,
        articles,
        articleMax,
        points,
        pointMax,
        complete:
            attrs.complete?.toLowerCase() === 'true' ||
            (articleMax > 0 && articles >= articleMax) ||
            (pointMax > 0 && points >= pointMax)
    }
}
