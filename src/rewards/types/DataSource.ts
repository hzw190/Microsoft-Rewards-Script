import type { Page } from 'patchright'
import type { RewardsState } from './RewardsState'
import type { EarnSearchCounters } from '../shared/parsers/RewardsPageParser'
import type { DailySetCheck } from '../shared/parsers/DailySetStatus'
import type { CheckInCheck } from '../app/BingAppCheckInStatus'
import type { MoreActivitiesCheck, MoreActivitiesPage } from '../shared/parsers/MoreActivitiesStatus'

// 网页端完成证明：浏览器模式实现，API 模式可缺省
export interface RewardsVerificationSource {
    isPartialDashboard?(): boolean
    getEarnSearchCounters?(): Promise<EarnSearchCounters | null>
    getDailySetStatus?(): Promise<DailySetCheck>
    getBingAppCheckInStatus?(): Promise<CheckInCheck>
    getMoreActivitiesStatus?(): Promise<MoreActivitiesCheck>
    getMoreActivitiesPage?(): Promise<MoreActivitiesPage>
    getMoreActivitiesStatusForDevices?(): Promise<MoreActivitiesCheck>
}

export interface TaskDataSource extends RewardsVerificationSource {
    reset(): void
    bootstrap(page: Page): Promise<void>
    getTaskData?(): Promise<RewardsState>
    getPageHtml(url: string, route: string): Promise<string | null>
}

export interface AccountDataSource extends TaskDataSource {
    getDashboardData(): Promise<RewardsState>
}
