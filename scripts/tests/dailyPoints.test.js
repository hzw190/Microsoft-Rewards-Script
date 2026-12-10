import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const ReactFunc = require('../../dist/rewards/shared/parsers/RewardsPageParser.js').default
const parser = new ReactFunc({ logger: { info() {}, debug() {}, warn() {}, error() {} } })
const flight = value => `<script>self.__next_f.push([1,${JSON.stringify(JSON.stringify(value))}])</script>`
test('daily total uses official account total rather than quota, offer points or balance', () => {
    const html = flight({
        balance: 5700,
        pointsCounters: { dailyOffer: 85, pc: { max: 60, progress: 60 }, totalPoints: 145 },
        pointsHistory: { lifetime: { earn: 33055, spend: 27355 } }
    })
    assert.equal(parser.dailyPointsFromPage(html), 145)
    assert.equal(parser.dailyPointsFromPage(flight({ totalPoints: 999 })), null)
    assert.equal(parser.dailyPointsFromPage(flight({ pointsCounters: { totalPoints: 0 }, pointsHistory: {} })), 0)
    assert.equal(
        parser.dailyPointsFromPage(flight({ pointsCounters: { totalPoints: 3, pc: { max: 60, progress: 0 } } })),
        3
    )
})
test('missing, conflicting, negative and string totals stay unknown', () => {
    for (const value of [-1, '145', null])
        assert.equal(
            parser.dailyPointsFromPage(flight({ pointsCounters: { totalPoints: value }, pointsHistory: {} })),
            null
        )
    assert.equal(parser.dailyPointsFromPage('login page'), null)
    assert.equal(
        parser.dailyPointsFromPage(
            flight([
                { pointsCounters: { totalPoints: 145 }, pointsHistory: {} },
                { pointsCounters: { totalPoints: 150 }, pointsHistory: {} }
            ])
        ),
        null
    )
})
