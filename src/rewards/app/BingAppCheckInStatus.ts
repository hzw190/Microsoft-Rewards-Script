import type { StreakState } from '../shared/parsers/RewardsPageParser'
import type { Promotion } from './types/AppDashboardData'

export interface CheckInCheck {
    status: 'complete' | 'pending' | 'unknown' | 'notApplicable'
    reason: string
}

export function checkBingAppStreak(streaks: readonly StreakState[]): CheckInCheck {
    const offers = streaks.filter(streak => streak.partner.toLowerCase() === 'bingapp')
    const streak = offers[0]
    if (offers.length !== 1 || !streak)
        return { status: 'unknown', reason: '新版网页未提供唯一的 Bing App 连续签到状态' }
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
        return { status: 'unknown', reason: 'Bing App 连续签到未启用或网页进度字段不完整' }
    }
    const full = streak.activitiesCompleted === streak.activitiesTotal
    if (full !== streak.isCurrentDayCompleted)
        return { status: 'unknown', reason: 'Bing App 连续签到的今日进度与完成标记不一致' }
    return {
        status: full ? 'complete' : 'pending',
        reason: `新版网页确认 Bing App 连续签到${full ? '今日已完成' : '今日尚未完成'}；今日进度=${streak.activitiesCompleted}/${streak.activitiesTotal}`
    }
}

export function checkLegacyAppCheckIn(promotions: readonly Promotion[], now = new Date()): CheckInCheck {
    const offers = promotions.filter(offer => offer.attributes.type === 'checkin')
    if (!offers.length) return { status: 'notApplicable', reason: '旧 App 接口没有签到活动，需以新版网页为准' }
    const updated = offers.map(offer => new Date(offer.attributes.last_updated ?? ''))
    if (updated.some(date => !Number.isFinite(date.getTime()) || date.getUTCFullYear() < 2000)) {
        return { status: 'unknown', reason: '旧 App 签到日期未初始化或无效（已忽略占位日期），需新版网页核实' }
    }
    const today = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
    const dates = updated.map(date => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' }))
    const done = dates.every(date => date === today)
    return {
        status: done ? 'complete' : 'pending',
        reason: done
            ? '旧 App 接口签到更新时间为今日'
            : `今日=${today}；旧 App 签到日期=${[...new Set(dates)].join('、')}`
    }
}
