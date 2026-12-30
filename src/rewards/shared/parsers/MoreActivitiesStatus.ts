import type { ParsedOffer } from './RewardsPageParser'

export interface MoreActivitiesDom {
    sections: number
    visible: boolean
    expanded: boolean
    listPresent: boolean
    progress: { earned: number; total: number; value: number | null; min: number; max: number } | null
    cards: {
        title: string
        description?: string
        href: string
        points: number | null
        completed: boolean
        visible: boolean
        redeem: boolean
        pointBadge: boolean
    }[]
}

export interface MoreActivitiesCheck {
    status: 'complete' | 'pending' | 'unknown' | 'notApplicable'
    reason: string
}

export interface MoreActivitiesPage {
    check: MoreActivitiesCheck
    offers: ParsedOffer[]
}

export function combineMoreActivitiesChecks(
    mobile: MoreActivitiesCheck,
    desktop: MoreActivitiesCheck
): MoreActivitiesCheck {
    const checks = [mobile, desktop]
    const status = checks.some(check => check.status === 'pending')
        ? 'pending'
        : checks.some(check => check.status === 'unknown')
          ? 'unknown'
          : checks.every(check => check.status === 'notApplicable')
            ? 'notApplicable'
            : 'complete'
    return { status, reason: `移动端：${mobile.reason}；桌面端：${desktop.reason}（两端任务可能重合，积分不相加）` }
}

// A Flight payload also includes Daily Set, quests and ads. Only a unique,
// visible point card in this section can authorize executing its offer.
export function matchMoreActivitiesOffers(dom: MoreActivitiesDom, offers: ParsedOffer[]): ParsedOffer[] {
    const normalize = (href: string): string => {
        try {
            const url = new URL(href)
            if (!['https:', 'http:'].includes(url.protocol)) return ''
            url.searchParams.delete('rnoreward')
            return url.href
        } catch {
            return ''
        }
    }
    const matched = dom.cards
        .filter(card => card.visible && !card.redeem && (card.points ?? 0) > 0)
        .flatMap(card => {
            let matches = offers.filter(
                offer =>
                    offer.title === card.title &&
                    offer.points === card.points &&
                    !offer.isPromotional &&
                    !offer.isLocked &&
                    offer.isCompleted === card.completed &&
                    normalize(card.href) !== '' &&
                    normalize(offer.destination) === normalize(card.href)
            )
            if (matches.length > 1 && card.description)
                matches = matches.filter(offer => offer.description === card.description)
            return matches.length === 1 ? matches : []
        })
    return matched.filter(offer => matched.filter(other => other.offerId === offer.offerId).length === 1)
}

// This function runs inside the page; keep it self-contained for page.evaluate().
export function collectMoreActivitiesDom(): MoreActivitiesDom {
    const sections = document.querySelectorAll('section#moreactivities')
    const section = sections[0]
    const result: MoreActivitiesDom = {
        sections: sections.length,
        visible: false,
        expanded: false,
        listPresent: false,
        progress: null,
        cards: []
    }
    if (!section) return result
    const visible = (element: Element): boolean =>
        !element.closest('[hidden], [aria-hidden="true"]') && element.getClientRects().length > 0
    result.visible = visible(section)
    result.expanded = !section.querySelector('button[aria-expanded="false"], [aria-hidden="true"]')
    result.listPresent = !!section.querySelector('.grid')
    const bars = section.querySelectorAll('[role="progressbar"]')
    const bar = bars[0]
    if (bars.length === 1 && bar) {
        const text = bar.parentElement?.querySelector('p')?.textContent?.replace(/[\s,]/g, '') ?? ''
        const match = /^(\d+)\/(\d+)$/.exec(text)
        const attrs = ['aria-valuenow', 'aria-valuemin', 'aria-valuemax'].map(name => bar.getAttribute(name))
        const numeric = (value: string | null | undefined): boolean =>
            value !== null && value !== undefined && value.trim() !== '' && Number.isFinite(Number(value))
        // Rewards renders NaN% for the mathematically undefined 0/0 group.
        // Preserve that explicit value separately from absent/broken ARIA fields.
        if (match && attrs.slice(1).every(numeric) && (numeric(attrs[0]) || attrs[0] === 'NaN')) {
            result.progress = {
                earned: Number(match[1]),
                total: Number(match[2]),
                value: attrs[0] === 'NaN' ? null : Number(attrs[0]),
                min: Number(attrs[1]),
                max: Number(attrs[2])
            }
        }
    }
    result.cards = [...section.querySelectorAll('a[href]')].map(card => {
        const href = card.getAttribute('href') ?? ''
        let redeem = false
        try {
            redeem = /^\/redeem(?:\/|$)/i.test(new URL(href, location.href).pathname)
        } catch {
            /* not a redeem link */
        }
        const badge = card.querySelector('.rounded-cornerCircular')
        const text = badge?.querySelector('p')?.textContent?.trim() ?? ''
        const completedLabel = [...card.querySelectorAll('div, p, span')].some(element =>
            /^(已完成|completed|complete)$/i.test(element.textContent?.trim() ?? '')
        )
        return {
            title: card.querySelector('p.text-globalBody2Strong')?.textContent?.trim() ?? '',
            description:
                card.querySelector('p.line-clamp-3.text-fgCtrlNeutralSecondaryRest')?.textContent?.trim() ?? '',
            href,
            points: /^\+?\s*\d+$/.test(text) ? Number(text.replace(/\s/g, '')) : null,
            completed: completedLabel && !!card.querySelector('.bg-statusSuccessRewardsBg'),
            visible: visible(card),
            redeem,
            // 只有带数字的圆角徽标才是积分徽标；壁纸/推广卡片上的勾选徽标没有文字，
            // 不能因为它带“已完成”标记就当成解析失败的积分卡。
            pointBadge: !!badge && /\d/.test(badge.textContent?.trim() ?? '')
        }
    })
    return result
}

export function checkMoreActivitiesDom(dom: MoreActivitiesDom): MoreActivitiesCheck {
    const unknown = (reason: string): MoreActivitiesCheck => ({ status: 'unknown', reason })
    if (dom.sections !== 1 || !dom.visible || !dom.expanded || !dom.listPresent)
        return unknown('更多推广区域缺失、折叠或列表未加载，无法核实完整列表')
    const progress = dom.progress
    if (
        !progress ||
        !Number.isSafeInteger(progress.earned) ||
        !Number.isSafeInteger(progress.total) ||
        progress.earned < 0 ||
        progress.total < 0 ||
        progress.earned > progress.total ||
        !Number.isFinite(progress.min) ||
        !Number.isFinite(progress.max) ||
        progress.max <= progress.min ||
        (progress.value !== null &&
            (!Number.isFinite(progress.value) || progress.value < progress.min || progress.value > progress.max))
    ) {
        return unknown('更多推广网页缺少有效积分总进度，无法核实完成')
    }
    if (progress.total === 0) {
        // 0/0 时页面仍可能挂着兑换广告、壁纸或历史已完成卡片，它们自带徽标/完成标记。
        // 只把“带积分但未完成”的卡片视为与 0 分矛盾；没有积分卡片即视为今日无任务。
        const scoreCards = dom.cards.filter(card => !card.redeem && (card.points ?? 0) > 0)
        if (
            (progress.value !== null && progress.value !== progress.min) ||
            scoreCards.some(card => !card.visible || !card.title)
        ) {
            return unknown('更多推广显示 0/0 分，但卡片或进度标记存在矛盾，无法确认无积分任务')
        }
        return {
            status: 'notApplicable',
            reason: `网页已核实=0/0 分；${dom.cards.length ? `仅有 ${dom.cards.length} 项非积分推广（如壁纸、兑换广告），` : ''}当前没有可执行的 UrlReward 积分任务`
        }
    }
    if (progress.value === null) return unknown('更多推广积分总进度无效，无法核实完成')
    const cards = dom.cards.filter(card => !card.redeem && card.points !== null && card.points > 0)
    if (
        dom.cards.some(card => !card.redeem && card.pointBadge && (card.points === null || card.points <= 0)) ||
        !cards.length ||
        cards.some(card => !card.visible || !card.title || !Number.isSafeInteger(card.points)) ||
        cards.reduce((sum, card) => sum + (card.points ?? 0), 0) !== progress.total
    ) {
        return unknown('更多推广积分卡片不完整或与总分不一致，无法核实完成')
    }
    const earned = cards.filter(card => card.completed).reduce((sum, card) => sum + (card.points ?? 0), 0)
    const percent = (progress.value - progress.min) / (progress.max - progress.min)
    if (earned !== progress.earned || Math.abs(percent - progress.earned / progress.total) > 0.011) {
        return unknown('更多推广总进度与卡片完成标记不一致，需继续核实')
    }
    const pending = cards.filter(card => !card.completed)
    return pending.length
        ? {
              status: 'pending',
              reason: `网页进度=${progress.earned}/${progress.total} 分；${pending.length} 项积分任务未完成`
          }
        : {
              status: 'complete',
              reason: `网页已核实=${progress.earned}/${progress.total} 分，${cards.length} 项积分任务均已完成（排除兑换广告）`
          }
}
