import test from 'node:test'
import assert from 'node:assert/strict'
import { SearchProgress } from '../../dist/rewards/shared/search/SearchProgress.js'

const progress = new SearchProgress({})
const counters = overrides => ({ activityAndQuiz: [], dailyPoint: [], ...overrides })

test('valid counters produce a usable quota', () => {
    const quotas = progress.calculateQuotas(
        counters({ pcSearch: [{ pointProgressMax: 60, pointProgress: 30 }], mobileSearch: [] })
    )

    assert.equal(quotas.desktop.available, true)
    assert.equal(quotas.desktop.remaining, 30)
    assert.equal(quotas.mobile.available, true)
    assert.equal(quotas.mobile.max, 0)
    assert.equal(quotas.edge.available, true)
})

test('missing mobile counters stay distinguishable from a zero quota', () => {
    const quotas = progress.calculateQuotas(counters({ pcSearch: [] }))

    assert.equal(quotas.mobile.available, false)
    assert.equal(quotas.mobile.max, 0)
    assert.equal(quotas.desktop.available, true)
    assert.equal(quotas.desktop.max, 0)
})

test('malformed counters are unavailable instead of being treated as complete', () => {
    for (const bad of [
        { pointProgressMax: 60, pointProgress: 999 },
        { pointProgressMax: 60, pointProgress: -1 },
        { pointProgressMax: 'abc', pointProgress: 0 },
        { pointProgressMax: 60 }
    ]) {
        const quotas = progress.calculateQuotas(counters({ pcSearch: [bad] }))
        assert.equal(quotas.desktop.available, false, JSON.stringify(bad))
        assert.equal(quotas.desktop.max, 0)
        assert.equal(quotas.desktop.remaining, 0)
    }
})

test('edge counters are split out of the desktop quota', () => {
    const quotas = progress.calculateQuotas(
        counters({
            pcSearch: [
                { pointProgressMax: 60, pointProgress: 60 },
                { offerId: 'edge_search', pointProgressMax: 30, pointProgress: 10 }
            ]
        })
    )

    assert.equal(quotas.desktop.available, true)
    assert.equal(quotas.desktop.max, 60)
    assert.equal(quotas.desktop.remaining, 0)
    assert.equal(quotas.edge.available, true)
    assert.equal(quotas.edge.max, 30)
    assert.equal(quotas.edge.remaining, 20)
})
