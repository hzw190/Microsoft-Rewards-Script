import assert from 'node:assert/strict'
import test from 'node:test'
import { AsyncLocalStorage } from 'node:async_hooks'
import { runSerialInterleave, isFirstAutorun } from '../../dist/util/SerialInterleave.js'
import { Search } from '../../dist/rewards/browser/search/BrowserSearch.js'
import { SearchProgress } from '../../dist/rewards/shared/search/SearchProgress.js'
import { SearchQueryQueue } from '../../dist/rewards/shared/query/SearchQueryQueue.js'

test('serial scheduler preserves platform context, removes completed tasks and never overlaps steps', async () => {
    const context = new AsyncLocalStorage()
    const events = []
    let inFlight = 0
    const task = (platform, steps) => {
        async function* session() {
            try {
                for (let i = 1; i <= steps; i++) {
                    assert.equal(context.getStore(), platform)
                    assert.equal(++inFlight, 1)
                    await Promise.resolve()
                    events.push(platform + i)
                    --inFlight
                    yield
                }
            } finally { assert.equal(context.getStore(), platform) }
        }
        const iterator = session()
        return { next: () => context.run(platform, () => iterator.next()), close: () => context.run(platform, () => iterator.return()) }
    }
    await runSerialInterleave([task('read', 2), task('mobile', 1), task('desktop', 3)])
    assert.deepEqual(events, ['read1', 'mobile1', 'desktop1', 'read2', 'desktop2', 'desktop3'])
    assert.equal(inFlight, 0)
    await runSerialInterleave([])
})

test('a fatal step closes suspended sessions before browser cleanup', async () => {
    const closed = []
    const paused = async function* () { try { yield; yield } finally { closed.push('paused') } }
    const iterator = paused()
    await assert.rejects(runSerialInterleave([
        { next: () => iterator.next(), close: () => iterator.return() },
        { next: async () => { throw Error('browser closed') }, close: async () => closed.push('failed') }
    ]), /browser closed/)
    assert.deepEqual(closed, ['paused', 'failed'])
})

test('only the explicitly numbered first scheduled attempt enables interleaving', () => {
    assert.equal(isFirstAutorun({ REWARDS_AUTORUN: '1', REWARDS_AUTORUN_ATTEMPT: '1' }), true)
    for (const env of [{}, { REWARDS_AUTORUN_ATTEMPT: '1' }, { REWARDS_AUTORUN: '1' }, { REWARDS_AUTORUN: '1', REWARDS_AUTORUN_ATTEMPT: '2' }, { REWARDS_AUTORUN: '1', REWARDS_AUTORUN_ATTEMPT: '3' }]) assert.equal(isFirstAutorun(env), false)
})

test('browser search keeps a single queue, tracker and refresh count across interleaved steps', async () => {
    const originals = [SearchProgress.prototype.getMissing, SearchQueryQueue.prototype.prepare, SearchQueryQueue.prototype.next]
    let performed = 0, prepared = 0, issued = 0
    const visits = [], messages = []
    try {
        SearchProgress.prototype.getMissing = async () => ({ totalPoints: Math.max(0, 10 - performed * 5), mobilePoints: 0, desktopPoints: Math.max(0, 10 - performed * 5), edgePoints: 0 })
        SearchQueryQueue.prototype.prepare = async () => { prepared++; return 2 }
        SearchQueryQueue.prototype.next = async () => 'query' + ++issued
        const bot = {
            userData: { currentPoints: 100 }, config: { searchSettings: { clusterSearch: true } },
            logger: { info: (...args) => messages.push(args[2]), warn: () => {}, error: () => {} },
            browser: { func: { synchronizeActiveBrowserCookies: async () => {} }, utils: { tryDismissAllMessages: async () => {} } }
        }
        const page = { goto: async url => visits.push(url), waitForLoadState: async () => {} }
        const search = new Search(bot)
        search.bingSearch = async (_page, query) => { performed++; assert.equal(query, 'query' + performed) }
        const session = search.steps(page, false)
        assert.equal((await session.next()).done, false)
        bot.userData.currentPoints += 3 // a reading credit between search steps
        assert.equal((await session.next()).done, false)
        const end = await session.next()
        assert.equal(end.done, true)
        assert.equal(end.value, 10)
        assert.equal(bot.userData.currentPoints, 113)
        assert.equal(prepared, 1)
        assert.equal(issued, 2)
        assert.equal(visits.length, 2) // initial navigation and final cleanup only
        assert.ok(messages.some(m => m.includes('pointsGained=10') && m.includes('searches=2')))
    } finally {
        SearchProgress.prototype.getMissing = originals[0]
        SearchQueryQueue.prototype.prepare = originals[1]
        SearchQueryQueue.prototype.next = originals[2]
    }
})

test('search stagnation limit survives yields instead of restarting a session each turn', async () => {
    const originals = [SearchProgress.prototype.getMissing, SearchQueryQueue.prototype.prepare, SearchQueryQueue.prototype.next]
    let performed = 0, prepared = 0
    try {
        SearchProgress.prototype.getMissing = async () => ({ totalPoints: 5, mobilePoints: 0, desktopPoints: 5, edgePoints: 0 })
        SearchQueryQueue.prototype.prepare = async () => { prepared++; return 1 }
        SearchQueryQueue.prototype.next = async () => 'query'
        const bot = { userData: { currentPoints: 100 }, config: { searchSettings: {} }, logger: { info: () => {}, warn: () => {}, error: () => {} }, browser: { func: { synchronizeActiveBrowserCookies: async () => {} }, utils: { tryDismissAllMessages: async () => {} } } }
        const search = new Search(bot)
        search.bingSearch = async () => { performed++ }
        const session = search.steps({ goto: async () => {}, waitForLoadState: async () => {} }, false)
        for await (const _ of session) { }
        assert.equal(performed, 10)
        assert.equal(prepared, 1)
        assert.equal(bot.userData.currentPoints, 100)
    } finally {
        SearchProgress.prototype.getMissing = originals[0]
        SearchQueryQueue.prototype.prepare = originals[1]
        SearchQueryQueue.prototype.next = originals[2]
    }
})
