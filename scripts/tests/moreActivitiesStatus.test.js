import test from 'node:test'
import assert from 'node:assert/strict'
import { checkMoreActivitiesDom } from '../../dist/rewards/shared/parsers/MoreActivitiesStatus.js'

const card = (overrides = {}) => ({
    title: 'Quote of the day',
    description: 'Start your day with a quote',
    href: 'https://www.bing.com/search?q=Quote+of+the+day&form=ML2BFU',
    points: 5,
    completed: false,
    visible: true,
    redeem: false,
    pointBadge: true,
    ...overrides
})

const dom = (overrides = {}) => ({
    sections: 1,
    visible: true,
    expanded: true,
    listPresent: true,
    progress: { earned: 0, total: 5, value: 0, min: 0, max: 100 },
    cards: [card()],
    ...overrides
})

// 桌面端“更多推广”里会挂一张壁纸 Widget 推广卡：带勾选/已完成标记，但没有积分徽标。
const wallpaperCard = card({
    title: 'Discover the world and earn up to 900 bonus points',
    description: 'Discover beautiful wallpapers and earn up to 900 more points each month.',
    href: 'https://www.bing.com/apps/wallpaper/themes/rewards_widget?pc=W430&brand=bing&index=0',
    points: null,
    completed: true,
    pointBadge: false
})

test('completed non-point promotional card does not break more activities verification', () => {
    const pending = checkMoreActivitiesDom(dom({ cards: [card(), wallpaperCard] }))
    assert.equal(pending.status, 'pending')
    assert.match(pending.reason, /网页进度=0\/5 分/)
    const complete = checkMoreActivitiesDom(
        dom({
            progress: { earned: 5, total: 5, value: 100, min: 0, max: 100 },
            cards: [card({ completed: true }), wallpaperCard]
        })
    )
    assert.equal(complete.status, 'complete')
    assert.match(complete.reason, /网页已核实=5\/5 分/)
})

test('a numeric point badge that failed to parse is still treated as incomplete data', () => {
    const broken = card({ points: null, pointBadge: true })
    assert.equal(checkMoreActivitiesDom(dom({ cards: [broken] })).status, 'unknown')
})

test('score cards must add up to the page total', () => {
    const mismatch = checkMoreActivitiesDom(
        dom({
            progress: { earned: 0, total: 15, value: 0, min: 0, max: 100 },
            cards: [card(), wallpaperCard]
        })
    )
    assert.equal(mismatch.status, 'unknown')
})

test('zero-score sections ignore completed non-point promotional cards', () => {
    const result = checkMoreActivitiesDom(
        dom({
            progress: { earned: 0, total: 0, value: null, min: 0, max: 100 },
            cards: [wallpaperCard, card({ points: null, pointBadge: false, href: 'https://rewards.bing.com/redeem' })]
        })
    )
    assert.equal(result.status, 'notApplicable')
})
