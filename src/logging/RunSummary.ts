import type { BotContext } from '../core/BotContext'
import type { AccountStats } from '../core/RunTypes'
import type { Logger } from './Logger'
import { activityKey, summarizeCompletion, summarizeRunCompletion } from '../rewards/shared/ActivityCompletion'
import { sanitizeLogMessage } from './LogMessage'

type SummaryContext = Pick<BotContext, 'logger' | 'userData' | 'activityResults' | 'accountIssues'>

export function logRunResult(
    logger: Pick<Logger, 'event'>,
    expectedAccounts: number,
    stats: AccountStats[],
    runStartTime: number,
    interrupted = false
): void {
    const completion = summarizeRunCompletion(stats)
    const pointsKnown = stats.length === expectedAccounts && stats.every(stat => stat.pointsKnown !== false)
    const pointsGained = stats.reduce((sum, stat) => sum + stat.collectedPoints, 0)
    const initialPoints = stats.reduce((sum, stat) => sum + stat.initialPoints, 0)
    const currentBalance = stats.reduce((sum, stat) => sum + stat.finalPoints, 0)
    const runtimeMinutes = Number(((Date.now() - runStartTime) / 60000).toFixed(1))
    const status =
        interrupted || stats.length !== expectedAccounts
            ? 'interrupted'
            : stats.some(stat => !stat.success)
              ? 'partial'
              : 'completed'
    logger.event(
        'main',
        'RUN-END',
        `${status === 'interrupted' ? '运行中断' : '全部账户完成'} | 处理账户数=${stats.length} | pointsGained=${pointsKnown ? pointsGained : 'unknown'}` +
            ` | 原余额=${initialPoints} | 现余额=${currentBalance} | 运行分钟=${runtimeMinutes} | status=${status}`,
        {
            kind: 'run',
            status,
            accountsProcessed: stats.length,
            pointsGained,
            pointsKnown,
            initialPoints,
            currentBalance,
            runtimeMinutes,
            completion
        }
    )
}

export function logAccountResult(context: SummaryContext, stats: AccountStats): void {
    const status = stats.status ?? (stats.success ? 'completed' : 'partial')
    const pointsKnown = stats.pointsKnown !== false
    if (!stats.completion) {
        const results = context.userData.userName === stats.email ? context.activityResults : []
        const keys = new Set(results.map(result => activityKey(result.activity, result, result.platform)))
        const otherIssues =
            context.userData.userName === stats.email
                ? [...context.accountIssues].filter(([key]) => !keys.has(key)).map(([, reason]) => reason)
                : []
        const accountReason =
            status === 'failed' || status === 'cancelled' || status === 'skipped' ? stats.error : otherIssues.join('; ')
        stats.completion = summarizeCompletion(results, accountReason || null)
    }
    const counts = stats.completion.counts
    const reason = stats.error ? sanitizeLogMessage(stats.error).slice(0, 2000) : undefined
    context.logger.event(
        'main',
        status === 'skipped' ? 'ACCOUNT-SKIP' : 'ACCOUNT-END',
        `账户完成: ${stats.email} | pointsGained=${pointsKnown ? stats.collectedPoints : 'unknown'}` +
            ` | 原余额=${stats.initialPoints} | 现余额=${stats.finalPoints}` +
            ` | 持续秒数=${stats.duration} | status=${status}` +
            (reason ? ` | reason=${JSON.stringify(reason)}` : '') +
            ` | 活动: ${counts.completed} 完成, ${counts.incomplete} 未完成, ${counts.unavailable} 不可用, ${counts.notApplicable} 不适用`,
        {
            kind: 'account',
            email: stats.email,
            status,
            initialPoints: stats.initialPoints,
            currentBalance: stats.finalPoints,
            pointsGained: stats.collectedPoints,
            pointsKnown,
            durationSeconds: stats.duration,
            reason,
            completion: stats.completion
        }
    )
}
