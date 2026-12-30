import type { inspectQuestFlight } from './PunchCardStatus'
import { URLs, isBingHost } from '../../../constants/urls'

export function isDesktopRewardsWeeklyQuest(offerId: string): boolean {
    return /_pcparent_RewardsApp_weekly_Exclusive_.+_punchcard$/i.test(offerId)
}

export interface DesktopQuestTask {
    id: string
    title: string
    description: string
    searchTerm: string | null
    scheduledDate: string | null
    status: 'complete' | 'due' | 'pastUnconfirmed' | 'future'
    evidence: 'completedMarker' | 'serverUnlocked' | 'weekdaySchedule' | 'appConfirmationRequired'
}

export interface DesktopQuestCheck {
    status: 'verified' | 'unknown' | 'expired'
    reason: string
    questId: string
    title: string | null
    url: string
    expiresAt: string | null
    checkedAt: string
    progress: { completed: number; total: number } | null
    tasks: DesktopQuestTask[]
}

// Web locks mean "Desktop Rewards app only", including already released days.
// The weekday is scheduling evidence, not proof that the app has unlocked a row.
export function classifyDesktopRewardsQuest(
    details: ReturnType<typeof inspectQuestFlight>,
    parentId: string,
    now = new Date()
): DesktopQuestCheck {
    const result: DesktopQuestCheck = {
        status: 'unknown',
        reason: 'rewards应用专属搜索奖励的日期或完整进度未能核实',
        questId: parentId,
        title: details.title,
        url: URLs.rewards.quest(parentId),
        expiresAt: details.expiresAt,
        checkedAt: now.toISOString(),
        progress: null,
        tasks: []
    }
    if (
        !isDesktopRewardsWeeklyQuest(parentId) ||
        details.check.status === 'unknown' ||
        details.rows.length !== 8 ||
        !details.title ||
        !details.expiresAt
    )
        return result
    const expiry = new Date(details.expiresAt)
    if (!Number.isFinite(expiry.getTime())) return result
    const dateInChina = (date: Date): string => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
    const endDate = dateInChina(expiry)
    const end = new Date(endDate + 'T00:00:00Z')
    // The validated layout is setup + Sunday through Saturday. Revalidate for
    // each campaign rather than guessing from a changing OctwN campaign name.
    if (end.getUTCDay() !== 0) return result
    const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
    const today = dateInChina(now)
    const suffix = parentId.split(/_RewardsApp_/i)[1]
    for (const [index, row] of details.rows.entries()) {
        const action = row.actions[0]
        let actionUrl: URL | null = null
        try {
            actionUrl = action?.href ? new URL(action.href) : null
        } catch {
            /* invalid action URL */
        }
        if (
            !row.complete &&
            index > 0 &&
            (row.actions.length !== 1 ||
                !action ||
                !new RegExp(`_urlreward_${weekdays[index - 1]}_RewardsApp_`, 'i').test(action.offerId) ||
                action.offerId.split(/_RewardsApp_/i)[1] !== suffix ||
                !actionUrl ||
                !isBingHost(actionUrl) ||
                !actionUrl.searchParams.get('q'))
        )
            return result
        const scheduledDate =
            index > 0 ? new Date(end.getTime() - (8 - index) * 86400000).toISOString().slice(0, 10) : null
        const status = row.complete
            ? 'complete'
            : index === 0 || action?.isLocked === false
              ? 'due'
              : scheduledDate! > today
                ? 'future'
                : scheduledDate === today
                  ? 'due'
                  : 'pastUnconfirmed'
        const searchTerm = actionUrl?.searchParams.get('q') ?? null
        result.tasks.push({
            id: action?.offerId ?? `${parentId}:${index === 0 ? 'setup' : weekdays[index - 1]}`,
            title: row.title,
            description: row.description,
            searchTerm,
            scheduledDate,
            status,
            evidence: row.complete
                ? 'completedMarker'
                : action?.isLocked === false
                  ? 'serverUnlocked'
                  : status === 'pastUnconfirmed'
                    ? 'appConfirmationRequired'
                    : 'weekdaySchedule'
        })
    }
    if (result.tasks[1]!.scheduledDate! > today) {
        result.tasks = []
        return result
    }
    result.progress = { completed: details.rows.filter(row => row.complete).length, total: details.rows.length }
    result.status = now >= expiry ? 'expired' : 'verified'
    result.reason =
        result.status === 'expired'
            ? '此每周活动已到期'
            : `网页进度=${result.progress.completed}/${result.progress.total}；按日期判定待办，应用专属锁与未来日期分别处理`
    return result
}
