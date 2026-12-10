import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { inspectQuestFlight } from '../../dist/rewards/shared/parsers/PunchCardStatus.js'
import { PunchCards } from '../../dist/rewards/browser/actions/BrowserPunchCards.js'
import ReactModule from '../../dist/rewards/shared/parsers/RewardsPageParser.js'
import { verifyAutorunTasks } from '../../dist/rewards/AutorunVerification.js'

const flight = readFileSync(new URL('./fixtures/punchcard-flight.txt', import.meta.url), 'utf8')
const html = text => `<script>self.__next_f.push([1,${JSON.stringify(text)}])</script>`
const quiet = { info() {}, warn() {}, error() {}, debug() {} }
const id = 'WW_pcparent_HalloweenQuestROWOct26_punchcard'
const earn = html(JSON.stringify(['/earn/quest/' + id, { title: '万圣节', children: ['+', '50'] }]))
function botFixture(page = html(flight.replace('"ariaLabel"', '"hash":"fixture-hash","ariaLabel"'))) {
    const bot = { config: { workers: { doPunchCards: true }, skipNonPointTasks: true }, logger: quiet,
        browser: { func: { getRewardsPageHtml: async url => url.includes('/quest/') ? page : earn } },
        activities: {}, nextActions: { reportActivity: 'test-action' }, userData: { currentPoints: 5143 } }
    bot.browser.react = new ReactModule.default(bot)
    return bot
}

test('real streamed page: five completed rows have no offer ID; urlreward child requires multiple days', () => {
    const result = inspectQuestFlight(flight)
    assert.equal(result.rows.length, 6)
    assert.equal(result.check.status, 'deferred')
    assert.match(result.check.reason, /5\/6.*2\/5 天/)
    assert.match(result.rows[1].offerIds[0], /urlreward/)
})
test('missing rows, missing summary, and contradictory progress stay unknown', () => {
    for (const text of ['', flight.replace('5/6 个任务', '6/6 个任务'), flight.replace('5/6 个任务','状态未知'), flight.replace(/^67:.*$/m, '')]) {
        assert.equal(inspectQuestFlight(text).check.status, 'unknown')
    }
})
test('one ordinary unfinished activity alongside a multi-day activity remains pending', () => {
    const text = flight.replace('5/6 个任务','4/6 个任务').replace('bg-statusSuccessRewardsBg', 'pending')
    assert.equal(inspectQuestFlight(text).check.status, 'pending')
})
test('complete requires both all row markers and the total to agree', () => {
    const text = flight.replace('5/6 个任务','6/6 个任务').replace('h-4 w-4 rounded-cornerCircular border border-ctrlChoiceBaseStrokeRest','bg-statusSuccessRewardsBg')
    assert.equal(inspectQuestFlight(text).check.status, 'complete')
})
test('PunchCard-only retries produce a final proof and do not submit cross-day URL rewards', async () => {
    const bot = botFixture()
    let submissions = 0, proof
    bot.browser.func.reportServerAction = async () => { submissions++; throw Error('Must not submit') }
    bot.activities.doClaimReward = async () => { submissions++; throw Error('Must not claim') }
    bot.logger = { ...quiet, info(_p, tag, message) { if (tag === 'AUTORUN-VERIFY') proof = JSON.parse(message) } }
    const detail = await bot.browser.func.getRewardsPageHtml('/quest/test')
    assert.equal(bot.browser.react.snapshotQuestPage(detail)[0].reportable, true)
    await new PunchCards(bot).runMobile({ dashboard: { punchCards: [] } })
    const saved = process.env.REWARDS_AUTORUN
    process.env.REWARDS_AUTORUN = '1'
    try { await verifyAutorunTasks(bot) } finally { if (saved === undefined) delete process.env.REWARDS_AUTORUN; else process.env.REWARDS_AUTORUN = saved }
    assert.equal(submissions, 0)
    assert.equal(proof.workers.doPunchCards.status, 'deferred')
})
test('login HTML and unavailable detail pages cannot establish completion', async () => {
    for (const page of ['<h1>Sign in</h1>', null]) assert.equal((await new PunchCards(botFixture(page)).verify()).status, 'unknown')
    const bot = botFixture(); bot.browser.func.getRewardsPageHtml = async () => '<h1>Sign in</h1>'
    assert.equal((await new PunchCards(bot).verify()).status, 'unknown')
})
