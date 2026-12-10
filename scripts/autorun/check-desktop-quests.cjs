const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const root = path.resolve(__dirname, '../..')
const { createBot } = require('../../dist/core/createBot.js')
const { loadConfig, loadAccounts } = require('../../dist/config/Load.js')
const { executionContext } = require('../../dist/core/ExecutionContext.js')
const { closeSessionStore } = require('../../dist/session/SessionStore.js')
const { URLs } = require('../../dist/constants/urls.js')
const {
    isDesktopRewardsWeeklyQuest,
    classifyDesktopRewardsQuest
} = require('../../dist/rewards/shared/parsers/DesktopRewardsQuestStatus.js')
const { processReminder } = require('./desktop-quest-reminders.cjs')

async function checkDesktopQuests() {
    const account = loadAccounts()[0]
    if (!account) throw new Error('No configured account')
    const bot = createBot({ ...loadConfig(), headless: true })
    const ctx = bot.context
    // 检查过程不写日志，避免污染提醒证据文件
    ctx.logger = { info() {}, warn() {}, error() {}, debug() {}, event() {}, success() {}, special() {} }
    return executionContext.run({ isMobile: false, account }, async () => {
        await ctx.sessions.signIn(account, false, false)
        try {
            const page = ctx.mainDesktopPage
            if (!page || page.isClosed()) throw new Error('Desktop page unavailable')
            // 只允许 GET/HEAD：检查绝不提交活动、搜索、领取或兑换
            await page
                .context()
                .route('**/*', route =>
                    ['GET', 'HEAD'].includes(route.request().method()) ? route.continue() : route.abort()
                )
            await page.goto(URLs.rewards.earn, { waitUntil: 'domcontentloaded', timeout: 30000 })
            await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {})
            await page.locator('section#quests').waitFor({ state: 'visible', timeout: 10000 })
            const parents = ctx.pageParser
                .snapshotQuestList(await page.content())
                .filter(parent => isDesktopRewardsWeeklyQuest(parent.offerId))
            const quests = []
            for (const parent of parents) {
                await page.goto(URLs.rewards.quest(parent.offerId), { waitUntil: 'domcontentloaded', timeout: 30000 })
                await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {})
                const details = ctx.pageParser.snapshotQuestDetails(await page.content())
                const heading = page.locator('h1')
                if ((await heading.count()) === 1) details.title = (await heading.innerText()).trim()
                quests.push(classifyDesktopRewardsQuest(details, parent.offerId))
            }
            return { checkedAt: new Date().toISOString(), quests }
        } finally {
            await ctx.sessions.closePlatform(account, false).catch(() => {})
        }
    })
}
function writeAtomic(file, value) {
    const temp = file + '.' + randomUUID() + '.tmp'
    fs.writeFileSync(temp, JSON.stringify(value, null, 2))
    if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak')
    fs.renameSync(temp, file)
}
function readLedger(file) {
    if (!fs.existsSync(file)) return null
    for (const candidate of [file, file + '.bak']) {
        try {
            const state = JSON.parse(fs.readFileSync(candidate, 'utf8').replace(/^\uFEFF/, ''))
            if (
                !state ||
                state.version !== 1 ||
                typeof state.delivered !== 'object' ||
                !state.delivered ||
                Array.isArray(state.delivered) ||
                typeof state.attempts !== 'object' ||
                !state.attempts ||
                Array.isArray(state.attempts)
            )
                throw new Error('Invalid ledger')
            return state
        } catch {
            /* try atomic backup */
        }
    }
    throw new Error('Reminder ledger cannot be recovered')
}
async function sendServerChan(notice) {
    const key = fs.readFileSync(path.join(root, '.automation/serverchan.key'), 'utf8').trim()
    if (!/^SCT[A-Za-z0-9]+$/.test(key)) throw new Error('Invalid notification credentials')
    const response = await fetch('https://sctapi.ftqq.com/' + key + '.send', {
        method: 'POST',
        body: new URLSearchParams({ title: notice.title, desp: notice.body }),
        signal: AbortSignal.timeout(20000)
    })
    if (!response.ok) return false
    return (await response.json()).code === 0
}
if (require.main === module) {
    process.chdir(root)
    const outIndex = process.argv.indexOf('--out')
    ;(async () => {
        if (outIndex < 0 || !process.argv[outIndex + 1]) throw new Error('Output path required')
        const file = path.resolve(process.argv[outIndex + 1])
        const ledger = path.join(root, '.automation/desktop-quest-reminders.json')
        const state = readLedger(ledger)
        const day = date => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
        if (
            process.argv.includes('--daily') &&
            state?.checkedAt &&
            day(new Date(state.checkedAt)) === day(new Date())
        ) {
            const skipped = {
                checkedAt: state.checkedAt,
                quests: state.observed ?? [],
                notification: { status: 'alreadyCheckedToday', notified: false, taskCount: 0 }
            }
            writeAtomic(file, skipped)
            console.log(JSON.stringify({ notification: skipped.notification }))
            return
        }
        const proof = await checkDesktopQuests()
        writeAtomic(file, proof)
        if (process.argv.includes('--notify')) {
            proof.notification = await processReminder(
                proof,
                { read: () => readLedger(ledger), write: state => writeAtomic(ledger, state) },
                sendServerChan
            )
            writeAtomic(file, proof)
            if (proof.notification.status === 'sendFailed') process.exitCode = 2
        }
        console.log(
            JSON.stringify({
                checkedAt: proof.checkedAt,
                quests: proof.quests.length,
                notification: proof.notification ?? { status: 'inspectionOnly' }
            })
        )
    })()
        .catch(() => {
            console.error('桌面每周任务检查或提醒未能完成；未执行应用专属任务，未把读取失败当作已完成。')
            process.exitCode = 1
        })
        .finally(closeSessionStore)
}
module.exports = { checkDesktopQuests, readLedger, writeAtomic }
