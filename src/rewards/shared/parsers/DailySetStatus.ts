import type { ParsedOffer, StreakState } from './RewardsPageParser'

type DailyCard = Pick<ParsedOffer, 'offerId' | 'title' | 'points' | 'isCompleted' | 'date'>
export interface DailySetCheck {
    status: 'complete' | 'pending' | 'unknown'
    reason: string
}

// Only today's Daily Set children count; search, App check-in and More Activities
// completion cannot prove that this separate group is complete.
export function checkDailySetPage(
    streaks: readonly StreakState[],
    offers: readonly DailyCard[],
    now = new Date()
): DailySetCheck {
    const unknown = (reason: string): DailySetCheck => ({ status: 'unknown', reason })
    const today = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
    const stamp = today.replaceAll('-', '')
    const daily = streaks.filter(streak => streak.partner.toLowerCase() === 'dailyset')
    const streak = daily[0]
    if (daily.length !== 1 || !streak) return unknown('新版网页缺少唯一的每日任务（Daily Set）今日进度')
    if (
        !streak.isEnabled ||
        !Number.isSafeInteger(streak.activitiesTotal) ||
        streak.activitiesTotal <= 0 ||
        !Number.isSafeInteger(streak.activitiesCompleted) ||
        streak.activitiesCompleted < 0 ||
        streak.activitiesCompleted > streak.activitiesTotal ||
        !Number.isSafeInteger(streak.totalDays) ||
        streak.totalDays <= 0 ||
        !Number.isSafeInteger(streak.currentDay) ||
        streak.currentDay < 0 ||
        streak.currentDay >= streak.totalDays
    ) {
        return unknown('每日任务（Daily Set）的网页进度缺失、未启用或无效')
    }
    const cards = offers.filter(
        offer => /^Gamification_DailySet_.*_(\d{8})_Child\d+$/i.exec(offer.offerId)?.[1] === stamp && offer.points > 0
    )
    if (
        cards.length !== streak.activitiesTotal ||
        new Set(cards.map(card => card.offerId)).size !== cards.length ||
        cards.some(
            card =>
                !Number.isSafeInteger(card.points) || card.points <= 0 || (card.date !== null && card.date !== today)
        )
    ) {
        return unknown(
            `每日任务网页卡片缺失、重复或日期不一致；今日进度=${streak.activitiesCompleted}/${streak.activitiesTotal}，不能把部分列表当作全部完成`
        )
    }
    const completed = cards.filter(card => card.isCompleted).length
    if (completed !== streak.activitiesCompleted || (completed === cards.length) !== streak.isCurrentDayCompleted) {
        return unknown('每日任务的今日总进度与卡片完成标记不一致，需继续核实')
    }
    const points = cards.reduce((sum, card) => sum + card.points, 0)
    return completed === cards.length
        ? {
              status: 'complete',
              reason: `新版网页已核实每日任务（Daily Set）今日=${completed}/${cards.length} 项完成；所列任务总分=${points}（不重复计入本次新增积分）`
          }
        : {
              status: 'pending',
              reason: `每日任务（Daily Set）今日=${completed}/${cards.length} 项完成；剩余=${cards.length - completed} 项`
          }
}
