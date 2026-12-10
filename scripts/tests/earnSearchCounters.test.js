import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const ReactFunc = require('../../dist/rewards/shared/parsers/RewardsPageParser.js').default
const parser = new ReactFunc({ logger: { info() {}, debug() {}, warn() {}, error() {} } })
const flight = value => `<script>self.__next_f.push([1,${JSON.stringify(JSON.stringify(value))}])</script>`

test('earn counters expose desktop and mobile quotas from the official page payload', () => {
    const html = flight({
        pointsCounters: {
            dailyOffer: 30,
            pc: { max: 60, progress: 60, originalMax: 60 },
            mobile: { max: 60, progress: 15 },
            totalPoints: 140,
            boostActivated: false
        },
        pointsHistory: { lifetime: { earn: 1, spend: 0 } }
    })

    assert.deepEqual(parser.earnSearchCounters(html), {
        desktop: { max: 60, progress: 60 },
        mobile: { max: 60, progress: 15 },
        boostActivated: false,
        dailyOffer: 30,
        totalPoints: 140
    })
})

test('an account without a mobile quota keeps it explicitly absent', () => {
    const counters = parser.earnSearchCounters(
        flight({
            pointsCounters: { dailyOffer: 0, pc: { max: 60, progress: 0 }, totalPoints: 0, boostActivated: true }
        })
    )

    assert.equal(counters.desktop?.max, 60)
    assert.equal(counters.desktop?.progress, 0)
    assert.equal(counters.mobile, null)
    assert.equal(counters.boostActivated, true)
})

test('progress is clamped to the quota and malformed values stay unknown', () => {
    const clamped = parser.earnSearchCounters(
        flight({ pointsCounters: { pc: { max: 60, progress: 90 }, totalPoints: 0 } })
    )
    assert.deepEqual(clamped.desktop, { max: 60, progress: 60 })
    assert.equal(clamped.mobile, null)
    assert.equal(clamped.dailyOffer, null)

    assert.equal(parser.earnSearchCounters(flight({ pointsCounters: { pc: { progress: 10 } } })), null)
    assert.equal(parser.earnSearchCounters('login page'), null)
})

test('conflicting counter carriers are not treated as proof', () => {
    const html =
        flight({ pointsCounters: { pc: { max: 60, progress: 0 }, totalPoints: 10 } }) +
        flight({ pointsCounters: { pc: { max: 60, progress: 60 }, totalPoints: 70 } })

    assert.equal(parser.earnSearchCounters(html), null)
})

test('available points only use a single official value', () => {
    assert.equal(parser.availablePointsFromPage(flight({ availablePoints: 13348 })), 13348)
    assert.equal(
        parser.availablePointsFromPage(flight({ availablePoints: 100 }) + flight({ availablePoints: 120 })),
        null
    )
    assert.equal(parser.availablePointsFromPage(flight({ availablePoints: '13348' })), 13348)
})
