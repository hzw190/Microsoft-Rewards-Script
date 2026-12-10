export type PunchCardCheck = {
    status: 'complete' | 'pending' | 'unknown' | 'notApplicable' | 'deferred'
    reason: string
}
export interface QuestRow {
    title: string
    complete: boolean
    offerIds: string[]
    days: { current: number; total: number } | null
    description: string
    actions: { offerId: string; href: string | null; isLocked: boolean | null; linkText: string }[]
}

// Completed rows no longer carry offerId/hash. Read the complete rendered row tree,
// including streamed references, instead of equating reportable links with all tasks.
export function inspectQuestFlight(flight: string): {
    check: PunchCardCheck
    rows: QuestRow[]
    title: string | null
    expiresAt: string | null
} {
    const records = new Map<string, unknown>()
    for (const line of flight.split('\n')) {
        const match = /^([a-f\d]+):([\s\S]*)$/i.exec(line)
        if (!match) continue
        try {
            records.set(match[1]!, JSON.parse(match[2]!))
        } catch {
            /* module/text records */
        }
    }
    const resolve = (value: unknown): unknown => {
        if (typeof value !== 'string') return value
        const ref = /^\$L?([a-f\d]+)$/i.exec(value)
        return ref ? records.get(ref[1]!) : value
    }
    const walk = (
        root: unknown,
        visit: (type: unknown, props: Record<string, unknown>) => void,
        seen = new Set<unknown>()
    ): void => {
        const value = resolve(root)
        if (!Array.isArray(value) || seen.has(value)) return
        seen.add(value)
        if (value[0] === '$' && value[3] && typeof value[3] === 'object') {
            const props = value[3] as Record<string, unknown>
            visit(value[1], props)
            walk(props.children, visit, seen)
        } else for (const child of value) walk(child, visit, seen)
    }
    const rows: QuestRow[] = [],
        totals = new Set<string>(),
        visited = new Set<unknown>()
    const titles = new Set<string>(),
        expiries = new Set<string>()
    for (const root of records.values())
        walk(
            root,
            (type, props) => {
                const text = typeof props.children === 'string' ? props.children : ''
                if (type === 'h1' && text.trim()) titles.add(text.trim())
                if (typeof props.expiresAt === 'string') {
                    const expiry = props.expiresAt.replace(/^\$D/, '')
                    if (Number.isFinite(Date.parse(expiry))) expiries.add(new Date(expiry).toISOString())
                }
                if (type === 'p' && /^(\d+)\s*\/\s*(\d+)\s*(?:个任务|tasks?)$/i.test(text)) totals.add(text)
                const classes = String(props.className ?? '').split(/\s+/)
                if (
                    type !== 'div' ||
                    !classes.includes('flex-row') ||
                    !classes.includes('gap-2') ||
                    !classes.includes('sm:gap-4')
                )
                    return
                let title = '',
                    complete = false
                const descriptions: string[] = [],
                    offerIds: string[] = []
                const actions: QuestRow['actions'] = []
                walk(props.children, (childType, child) => {
                    if (childType === 'h3' && typeof child.children === 'string') title = child.children
                    if (childType === 'p' && typeof child.children === 'string') descriptions.push(child.children)
                    if (
                        String(child.className ?? '')
                            .split(/\s+/)
                            .includes('bg-statusSuccessRewardsBg')
                    )
                        complete = true
                    if (typeof child.offerId === 'string') {
                        offerIds.push(child.offerId)
                        actions.push({
                            offerId: child.offerId,
                            href: typeof child.href === 'string' ? child.href : null,
                            isLocked: typeof child.isLocked === 'boolean' ? child.isLocked : null,
                            linkText: typeof child.linkText === 'string' ? child.linkText : ''
                        })
                    }
                })
                if (!title) return
                const description = descriptions.join(' ')
                const days = /(?:搜索|search)/i.test(description)
                    ? /(\d+)\s*\/\s*(\d+)\s*(?:天已完成|days?\s+completed)/i.exec(description)
                    : null
                rows.push({
                    title,
                    complete,
                    offerIds,
                    days: days ? { current: Number(days[1]), total: Number(days[2]) } : null,
                    description,
                    actions
                })
            },
            visited
        )
    const metadata = {
        title: titles.size === 1 ? [...titles][0]! : null,
        expiresAt: expiries.size === 1 ? [...expiries][0]! : null
    }
    const unknown = (reason: string) => ({ check: { status: 'unknown' as const, reason }, rows, ...metadata })
    if (totals.size !== 1) return unknown('打卡网页缺少唯一的任务总进度')
    const total = /^(\d+)\s*\/\s*(\d+)/.exec([...totals][0]!)!
    const done = Number(total[1]),
        max = Number(total[2])
    if (
        max <= 0 ||
        done > max ||
        rows.length !== max ||
        rows.filter(row => row.complete).length !== done ||
        new Set(rows.map(row => row.title)).size !== rows.length
    )
        return unknown('打卡网页任务列表与总进度不一致')
    const pending = rows.filter(row => !row.complete)
    if (!pending.length)
        return { check: { status: 'complete', reason: `网页已核实打卡=${done}/${max} 项完成` }, rows, ...metadata }
    const deferred = pending.every(
        row => row.days && row.days.total > 1 && row.days.current >= 0 && row.days.current < row.days.total
    )
    return {
        check: {
            status: deferred ? 'deferred' : 'pending',
            reason:
                `网页打卡=${done}/${max} 项完成；` +
                (deferred
                    ? pending
                          .map(row => `${row.title}：跨天搜索=${row.days!.current}/${row.days!.total} 天`)
                          .join('；') + '，需按活动间隔继续搜索，当日重复上报不能完成'
                    : `剩余 ${pending.length} 项未完成：${pending.map(row => row.title).join('、')}`)
        },
        rows,
        ...metadata
    }
}
