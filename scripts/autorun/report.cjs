const fs = require('node:fs')
const path = require('node:path')

const names = {
    doDailySet: '每日任务（Daily Set）',
    doMorePromotions: '更多推广 / UrlReward',
    doAppPromotions: '应用推广',
    doReadToEarn: '读文章',
    doDailyCheckIn: 'Bing App 连续签到',
    doPunchCards: 'PunchCard',
    doDesktopSearch: '桌面搜索',
    doMobileSearch: '移动搜索',
    doClaimBonusPoints: '积分领取',
    doActivateSearchPerk: '搜索加成',
    doBonusSearches: '奖励搜索',
    doVisualSearch: '视觉搜索',
    doDailySearchBonus: '壁纸应用专属搜索奖励',
    doRewardsAppSearchBonus: 'rewards应用专属搜索奖励',
    doOutlookExplore: '在 Outlook 中探索'
}
const resolved = new Set(['complete', 'notApplicable', 'deferred'])
const number = value => (/^-?\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null)
const strongStates = new Set(['complete', 'pending', 'notApplicable', 'deferred'])
const weakUnknownReasons =
    /^(未获得完成证明|该轮启动或账户流程中断|部分仪表板不能证明完整活动列表已完成|没有可读取的运行报告|最终仪表板读取失败|最终 App 仪表板无法读取|仪表板复核失败；运行日志没有搜索额度证明，需重新读取服务端状态|搜索额度字段缺失|App 访问令牌未取得，相关任务未执行；需恢复 App 登录连接后重试)$/
const weakUnknownReason = reason => !reason || weakUnknownReasons.test(reason)
const strongWorker = value =>
    Boolean(
        value && (strongStates.has(value.status) || (value.status === 'unknown' && !weakUnknownReason(value.reason)))
    )
const eventsFrom = text =>
    text
        .replace(/^\uFEFF/, '')
        .replace(/\x1b\[[0-9;]*m/g, '')
        .split(/\r?\n/)
        .map((line, order) => {
            const m =
                /^\[([^\]]+)\] \[([^\]]+)\] \[(INFO|WARN|ERROR|DEBUG)\] (MAIN|MOBILE|DESKTOP) \[([^\]]+)\] (.*)$/.exec(
                    line
                )
            return (
                m && {
                    date: m[1],
                    account: m[2],
                    level: m[3],
                    platform: m[4],
                    tag: m[5],
                    message: m[6],
                    order,
                    time: Date.parse(m[1])
                }
            )
        })
        .filter(Boolean)
        .sort((a, b) => (Number.isFinite(a.time) && Number.isFinite(b.time) ? a.time - b.time : 0) || a.order - b.order)

function parseAttempt(text, options) {
    const workers = options.workers.filter(key => Object.hasOwn(names, key))
    const events = eventsFrom(text)
    const accounts = {}
    const creditLedger = new Map()
    const ensure = id =>
        (accounts[id] ??= {
            id,
            gained: null,
            balance: null,
            initial: null,
            ended: false,
            fatal: false,
            creditUnconfirmed: [],
            creditConfirmed: [],
            workers: Object.fromEntries(workers.map(key => [key, { status: 'unknown', reason: '未获得完成证明' }]))
        })
    const set = (a, key, status, reason) => {
        if (a.workers[key]) a.workers[key] = { status, reason }
    }
    let ended = false,
        fatal = false
    for (const e of events) {
        if (e.tag === 'RUN-END') ended = true
        if (
            /ACCOUNT-ERROR|ACCOUNT-SKIP|WORKER-ERROR|FLOW-ERROR/.test(e.tag) ||
            (e.tag === 'BOT-WARNING' && /跳过/.test(e.message))
        )
            fatal = true
        if (e.account === 'MAIN') continue
        const a = ensure(e.account),
            m = e.message
        if (e.tag === 'ACCOUNT-BALANCE') {
            const initial = number(/(?:^|\|)\s*initialBalance=(\d+)(?:\s*\||$)/.exec(m)?.[1])
            if (initial !== null && a.initial === null) a.initial = initial
        }
        // An interrupted account can have real credits without ACCOUNT-END.
        // Accept individual credited transactions, not summaries or request success.
        const creditedEvent =
            e.level === 'INFO' &&
            ((e.tag === 'URL-REWARD' && /领取成功/.test(m) && /completed=true\b/.test(m)) ||
                (e.tag === 'DAILY-CHECK-IN' && /请求积分已到账|每日签到完成/.test(m)) ||
                (e.tag === 'READ-TO-EARN' && /已阅读第/.test(m)) ||
                (e.tag === 'SEARCH-BING' && /^pointsGained=/.test(m)))
        if (creditedEvent) {
            const gain = number(/(?:^|\|)\s*pointsGained=(\d+)(?:\s*\||$)/.exec(m)?.[1])
            const balance = number(/(?:^|\|)\s*currentBalance=(\d+)(?:\s*\||$)/.exec(m)?.[1])
            if (gain > 0 && balance !== null && balance >= gain) {
                if (!creditLedger.has(a.id)) creditLedger.set(a.id, [])
                creditLedger.get(a.id).push([balance - gain, balance])
            }
        }
        if (e.tag === 'DAILY-POINTS') {
            try {
                const point = JSON.parse(m)
                const timestamp = Date.parse(point.checkedAt)
                const actualDay = Number.isFinite(timestamp)
                    ? new Intl.DateTimeFormat('en-CA', {
                          timeZone: 'Asia/Shanghai',
                          year: 'numeric',
                          month: '2-digit',
                          day: '2-digit'
                      }).format(timestamp)
                    : null
                a.dailyPoints = {
                    day: point.day,
                    earned:
                        typeof point.earned === 'number' &&
                        Number.isSafeInteger(point.earned) &&
                        point.earned >= 0 &&
                        actualDay === point.day &&
                        point.source === 'rewards-earn-pointsCounters'
                            ? point.earned
                            : null,
                    checkedAt: point.checkedAt,
                    source: point.source
                }
            } catch {
                a.dailyPoints = null
            }
        }
        if (
            /ACCOUNT-ERROR|ACCOUNT-SKIP|WORKER-ERROR|FLOW-ERROR/.test(e.tag) ||
            (e.tag === 'BOT-WARNING' && /跳过/.test(e.message))
        )
            a.fatal = true
        if (e.tag === 'SEARCH-MANAGER') {
            for (const [label, key] of [
                ['移动端', 'doMobileSearch'],
                ['桌面端', 'doDesktopSearch']
            ]) {
                const match = new RegExp(
                    label + '：(skip \\(complete, (\\d+)\\/(\\d+)\\)|run \\([^)]*missing (\\d+)\\))'
                ).exec(m)
                if (match)
                    set(
                        a,
                        key,
                        match[4] ? 'pending' : Number(match[3]) === 0 ? 'notApplicable' : 'complete',
                        match[4] ? `仍缺${match[4]}分` : `搜索额度已核实=${match[3]}/${match[2]}`
                    )
            }
        }
        if (e.tag === 'ACCOUNT-END') {
            const points =
                /(?:获得积分|pointsGained)=(-?\d+) \| (?:原余额|previousBalance)=(-?\d+) \| (?:现余额|currentBalance)=(-?\d+)/.exec(
                    m
                )
            if (points) {
                a.gained = number(points[1])
                a.initial = number(points[2])
                a.balance = number(points[3])
                a.ended = true
            }
        }
        if (e.tag === 'AUTORUN-VERIFY') {
            try {
                const proof = JSON.parse(m)
                for (const [key, value] of Object.entries(proof.workers || {})) {
                    if (!['complete', 'pending', 'unknown', 'notApplicable', 'deferred'].includes(value.status))
                        continue
                    const finalUnknown =
                        value.status === 'unknown' &&
                        /最终仪表板读取失败|仪表板复核失败；运行日志没有搜索额度证明|搜索额度字段缺失|最终 App 仪表板无法读取/.test(
                            value.reason || ''
                        )
                    if (finalUnknown && strongWorker(a.workers[key])) continue
                    set(a, key, value.status, value.reason || '最终服务端复核')
                    // A complete final PunchCard inventory supersedes earlier transient
                    // request failures; a no-task log on another platform never does.
                    if (key === 'doPunchCards' && ['complete', 'pending', 'deferred'].includes(value.status))
                        a.punchFailed = false
                }
            } catch {
                a.fatal = true
            }
            continue
        }
        if (e.tag === 'WEB-PROMOTIONS-VERIFY') {
            const web = /^(complete|pending|unknown|notApplicable) \| (.*)$/.exec(m)
            if (web) set(a, 'doMorePromotions', web[1], web[2] || '更多推广网页复核')
            continue
        }
        for (const [tag, key] of [
            ['DAILY-SET', 'doDailySet'],
            ['MORE-PROMOTIONS', 'doMorePromotions']
        ]) {
            if (e.tag !== tag) continue
            if (
                e.tag === 'DAILY-SET' &&
                /每日任务（Daily Set）网页复核/.test(m) &&
                /status=(complete|pending|unknown)\b/.test(m)
            ) {
                set(
                    a,
                    key,
                    /status=(complete|pending|unknown)\b/.exec(m)[1],
                    m.split(' | ').slice(2).join(' | ') || '每日任务网页复核'
                )
                continue
            }
            if (e.tag === 'DAILY-SET' && /每日任务（Daily Set）今日已完成，跳过/.test(m)) {
                set(a, key, 'complete', '新版网页已核实今日整组完成，跳过重复执行')
                continue
            }
            if (e.tag === 'MORE-PROMOTIONS' && /更多推广 \/ UrlReward 今日已完成，跳过/.test(m)) {
                set(a, key, 'complete', '新版网页已核实今日整组完成，跳过重复执行')
                continue
            }
            if (e.tag === 'MORE-PROMOTIONS' && /更多推广 \/ UrlReward 当前无积分任务，跳过/.test(m)) {
                set(a, key, 'notApplicable', '网页已核实当前仅有非积分推广，没有可执行积分任务')
                continue
            }
            if (e.tag === 'DAILY-SET' && /完整接口明确返回今日无适用/.test(m)) {
                set(a, key, 'notApplicable', '完整接口明确返回今日无每日任务')
                continue
            }
            const remaining = /未确认完成=(\d+)/.exec(m)
            if (remaining) set(a, key, Number(remaining[1]) ? 'pending' : 'complete', `复核未完成=${remaining[1]}`)
            else if (/所有.*已完成/.test(m)) set(a, key, 'complete', '程序报告已完成')
            else if (/复核失败|不能确认|失败/.test(m) || e.level === 'ERROR') set(a, key, 'unknown', '活动复核失败')
        }
        const perkProof =
            e.tag === 'ACTIVATE-SEARCH-PERK' &&
            (/没有搜索倍数加成|没有搜索加成/.test(m)
                ? { status: 'notApplicable', reason: '没有搜索加成' }
                : /已激活（或不可激活）|不可重复激活/.test(m)
                  ? { status: 'deferred', reason: '搜索加成不可重复激活' }
                  : /已激活/.test(m)
                    ? { status: 'complete', reason: '搜索加成已激活' }
                    : null)
        if (perkProof) set(a, 'doActivateSearchPerk', perkProof.status, perkProof.reason)
        if (e.tag === 'URL-REWARD' && /失败|尚未确认|无法领取/.test(m))
            set(a, /^每日活动/.test(m) ? 'doDailySet' : 'doMorePromotions', 'pending', '活动或积分到账尚未确认')
        if (e.tag === 'URL-REWARD') {
            const key = /^每日活动/.test(m) ? 'doDailySet' : 'doMorePromotions'
            const offer = /offerId=([^\s|]+)/.exec(m)?.[1] || '__unknown_offer__'
            if (/尚未确认积分到账/.test(m)) a.creditUnconfirmed.push({ worker: key, offer })
            const credited =
                /积分到账已确认/.test(m) ||
                (/领取成功/.test(m) &&
                    /(?:^|\|)\s*completed=true(?:\s*\||$)/.test(m) &&
                    (number(/(?:^|\|)\s*pointsGained=(\d+)(?:\s*\||$)/.exec(m)?.[1]) ?? 0) > 0)
            if (credited) {
                a.creditConfirmed.push({ worker: key, offer })
                a.creditUnconfirmed = a.creditUnconfirmed.filter(v => v.worker !== key || v.offer !== offer)
            }
        }
        if (e.tag === 'APP-PROMOTIONS' && /所有.*已完成/.test(m))
            set(a, 'doAppPromotions', 'complete', '程序报告已完成')
        if (e.tag === 'APP-REWARD' && (e.level === 'ERROR' || /未获得积分|令牌不可用/.test(m)))
            set(a, 'doAppPromotions', 'unknown', '应用推广尚未经过服务端复核')
        if (e.tag === 'READ-TO-EARN') {
            if (/今日阅读任务已完成|读文赚积分已完成/.test(m)) set(a, 'doReadToEarn', 'complete', '阅读额度已完成')
            else if (/没有可用的阅读积分活动/.test(m)) set(a, 'doReadToEarn', 'notApplicable', '当前没有阅读活动')
            else if (/仍有未确认任务|尚未确认|未被接受|失败|令牌不可用/.test(m))
                set(a, 'doReadToEarn', 'pending', '阅读进度或到账尚未确认')
        }
        if (e.tag === 'DAILY-CHECK-IN') {
            if (/Bing App 连续签到网页复核/.test(m) && /status=(complete|pending|unknown)\b/.test(m))
                set(
                    a,
                    'doDailyCheckIn',
                    /status=(complete|pending|unknown)\b/.exec(m)[1],
                    m.split(' | ').slice(2).join(' | ') || '新版网页签到复核'
                )
            else if (/Bing App 连续签到已完成，跳过/.test(m))
                set(a, 'doDailyCheckIn', 'complete', '新版网页已确认今日完成，跳过重复提交')
            else if (/Bing App 连续签到请求积分已到账/.test(m))
                set(a, 'doDailyCheckIn', 'unknown', '请求积分已到账，完成状态待新版网页核实')
            else if (/完成但未获得积分|未确认获得积分/.test(m))
                set(a, 'doDailyCheckIn', 'unknown', '零积分响应不能证明今日签到完成')
            else if (/每日签到完成/.test(m) && /pointsGained=[1-9]\d*/.test(m))
                set(a, 'doDailyCheckIn', 'complete', '签到积分已到账')
            else if (e.level === 'ERROR' || /令牌不可用/.test(m)) set(a, 'doDailyCheckIn', 'unknown', '无法确认签到')
        }
        if (/^SEARCH/.test(e.tag) && /remaining=(\d+)/.test(m) && /Completed Bing searches/.test(m)) {
            const n = /remaining=(\d+)/.exec(m)[1]
            set(
                a,
                e.platform === 'MOBILE' ? 'doMobileSearch' : 'doDesktopSearch',
                Number(n) ? 'pending' : 'complete',
                `搜索剩余=${n}`
            )
        }
        if (e.tag === 'CLAIM-BONUS-POINTS') {
            if (/领取奖励积分完成/.test(m)) set(a, 'doClaimBonusPoints', 'complete', '领取已确认')
            else if (/没有可领取的积分/.test(m)) set(a, 'doClaimBonusPoints', 'notApplicable', '没有可领取积分')
            else if (e.level === 'ERROR' || /跳过/.test(m))
                set(a, 'doClaimBonusPoints', 'unknown', '领取功能不可用或失败')
        }
        if (e.tag === 'PUNCHCARD') {
            if (/本轮处理结束，待网页复核|任务 ".*" 已完成/.test(m))
                set(a, 'doPunchCards', 'unknown', '子任务提交不代表完成，缺少整张打卡网页进度复核')
            if (/没有可执行的任务/.test(m)) set(a, 'doPunchCards', 'notApplicable', '没有符合当前配置的可执行积分任务')
            else if (/多天搜索任务|奖励可手动兑换/.test(m))
                set(a, 'doPunchCards', 'deferred', '多天任务或需要手动兑换，不能靠当日重复运行完成')
            if (e.level === 'ERROR' || /失败|不可用|已确认=false/.test(m)) {
                a.punchFailed = true
                set(a, 'doPunchCards', 'unknown', '打卡状态或上报未确认')
            }
        }
        if (e.tag === 'ACTIVATE-SEARCH-PERK') {
            if (e.level === 'ERROR' || /未被确认|跳过|无法激活/.test(m))
                set(a, 'doActivateSearchPerk', 'unknown', '搜索加成未确认')
        }
        if (/^SEARCH/.test(e.tag) && /Bonus farming complete/.test(m))
            set(a, 'doBonusSearches', 'complete', '奖励搜索已完成')
        if (/^SEARCH/.test(e.tag) && /No active search-bonus offer|no longer present/.test(m))
            set(a, 'doBonusSearches', 'notApplicable', '当前没有奖励搜索活动')
        if (e.tag === 'VISUAL-SEARCH' && /今日已完成|当日.*已.*记录|当日.*已完成/.test(m))
            set(a, 'doVisualSearch', 'complete', '视觉搜索已确认')
        if (e.tag === 'VISUAL-SEARCH' && /该账户无法使用视觉搜索/.test(m))
            set(a, 'doVisualSearch', 'notApplicable', '当前账户无此活动')
        if (e.tag === 'DAILY-SEARCH-BONUS') {
            if (/壁纸应用专属搜索奖励已领取|壁纸应用专属搜索奖励已到账|每日搜索奖励已领取|每日搜索奖励已到账/.test(m))
                set(a, 'doDailySearchBonus', 'complete', m.split(' | ')[0])
            else if (/当前账户没有壁纸应用专属搜索奖励|当前账户没有每日搜索奖励/.test(m))
                set(a, 'doDailySearchBonus', 'notApplicable', '当前账户没有壁纸应用专属搜索奖励（壁纸 Widget）')
            else if (
                /壁纸应用专属搜索奖励未到账|壁纸应用专属搜索奖励检查失败|壁纸应用专属搜索奖励上报结果|每日搜索奖励未到账|每日搜索奖励检查失败|每日搜索奖励上报结果/.test(
                    m
                )
            )
                set(a, 'doDailySearchBonus', 'pending', '壁纸应用专属搜索奖励到账尚未确认')
        }
        if (e.tag === 'REWARDS-APP-BONUS') {
            if (
                /rewards应用专属搜索奖励已完成|rewards应用专属搜索奖励没有已解锁待办|rewards应用专属搜索奖励已全部完成/.test(
                    m
                )
            )
                set(a, 'doRewardsAppSearchBonus', 'complete', m.split(' | ')[0])
            else if (
                /rewards应用专属搜索奖励处理失败|rewards应用专属搜索奖励未确认|rewards应用专属搜索奖励处理次数达到上限|rewards应用专属搜索奖励无法开始|没有rewards应用专属搜索奖励/.test(
                    m
                )
            )
                set(a, 'doRewardsAppSearchBonus', 'pending', 'rewards应用专属搜索奖励尚未确认完成')
        }
        if (e.tag === 'OUTLOOK-EXPLORE') {
            if (/在 Outlook 中探索任务已完成|在 Outlook 中探索任务今日已完成/.test(m))
                set(a, 'doOutlookExplore', 'complete', m.split(' | ')[0])
            else if (/当前没有在 Outlook 中探索的任务|在 Outlook 中探索任务没有待办/.test(m))
                set(a, 'doOutlookExplore', 'notApplicable', '当前没有在 Outlook 中探索的任务')
            else if (
                /在 Outlook 中探索任务未确认|在 Outlook 中探索任务无法开始|在 Outlook 中探索任务卡片未确认/.test(m)
            )
                set(a, 'doOutlookExplore', 'pending', '在 Outlook 中探索任务尚未确认完成')
        }
    }
    if (!Object.keys(accounts).length) ensure('__unidentified__')
    // Legacy "all complete" messages based on an incomplete flyout list are not evidence.
    for (const a of Object.values(accounts)) {
        if (a.gained === null) {
            const credits = (creditLedger.get(a.id) || []).sort((x, y) => x[0] - y[0])
            if (credits.length) {
                const initial = credits[0][0]
                let last = initial,
                    contiguous = true
                for (const [before, after] of credits) {
                    if (before > last) {
                        contiguous = false
                        break
                    }
                    last = Math.max(last, after)
                }
                // Merging wallet intervals prevents duplicate credit logs from adding twice.
                if (contiguous && (a.initial === null || a.initial === initial)) {
                    a.initial = initial
                    a.balance = last
                    a.gained = last - initial
                    a.gainedSource = 'credited-wallet-transactions'
                }
            }
        }
        for (const item of a.creditUnconfirmed)
            set(a, item.worker, 'unknown', '服务端任务状态已处理，但对应积分到账仍未确认')
        if (a.punchFailed) set(a, 'doPunchCards', 'unknown', '至少一个打卡流程未确认，其他平台无任务不能覆盖该错误')
        if (
            events.some(e => e.account === a.id && e.tag === 'GET-DASHBOARD-DATA' && /部分仪表板/.test(e.message)) &&
            !events.some(e => e.account === a.id && e.tag === 'AUTORUN-VERIFY')
        ) {
            const webDaily = events.some(
                e => e.account === a.id && e.tag === 'DAILY-SET' && /每日任务（Daily Set）网页复核/.test(e.message)
            )
            if (!webDaily) set(a, 'doDailySet', 'unknown', '部分仪表板不能证明完整活动列表已完成')
            const webMore = events.some(
                e =>
                    e.account === a.id &&
                    e.tag === 'WEB-PROMOTIONS-VERIFY' &&
                    /^(complete|pending|unknown|notApplicable) \| /.test(e.message)
            )
            if (!webMore) set(a, 'doMorePromotions', 'unknown', '部分仪表板不能证明完整活动列表已完成')
        }
    }
    const finished =
        options.exitCode === 0 && ended && !fatal && Object.values(accounts).every(a => a.ended && !a.fatal)
    return {
        version: 2,
        attempt: options.attempt,
        workers,
        exitCode: options.exitCode,
        finished,
        accounts: Object.values(accounts),
        createdAt: new Date().toISOString()
    }
}

function mergeReports(reports, requiredWorkers) {
    const accounts = new Map()
    let latest = 0,
        unattributedUnknown = false
    for (const report of [...reports].sort((a, b) => a.attempt - b.attempt)) {
        latest = Math.max(latest, report.attempt)
        for (const item of report.accounts) {
            if (item.id === '__unidentified__') {
                unattributedUnknown = true
                for (const a of accounts.values()) {
                    a.gainsKnown = false
                    a.finished = false
                    for (const key of report.workers)
                        if (a.workers[key] && !strongWorker(a.workers[key]))
                            a.workers[key] = { status: 'unknown', reason: '该轮启动或账户流程中断' }
                }
                continue
            }
            const a = accounts.get(item.id) || {
                id: item.id,
                gained: 0,
                gainsKnown: !unattributedUnknown,
                balance: null,
                balanceAttempt: null,
                creditUnconfirmed: [],
                workers: Object.fromEntries(
                    requiredWorkers.map(k => [k, { status: 'unknown', reason: '未获得完成证明' }])
                )
            }
            if (item.gained === null) a.gainsKnown = false
            else a.gained += item.gained
            if (item.balance !== null) {
                a.balance = item.balance
                a.balanceAttempt = report.attempt
            }
            // Keep the last successful same-day website snapshot when a retry is
            // interrupted before reading the panel. Never sum snapshots or carry
            // yesterday's total into a new day.
            const point = item.dailyPoints
            const checked = Date.parse(point?.checkedAt)
            const checkedDay = Number.isFinite(checked)
                ? new Intl.DateTimeFormat('en-CA', {
                      timeZone: 'Asia/Shanghai',
                      year: 'numeric',
                      month: '2-digit',
                      day: '2-digit'
                  }).format(new Date(checked))
                : null
            const validPoint =
                point &&
                point.day === checkedDay &&
                point.source === 'rewards-earn-pointsCounters' &&
                typeof point.earned === 'number' &&
                Number.isSafeInteger(point.earned) &&
                point.earned >= 0
            if (validPoint) {
                if (!a.dailyPoints || point.day !== a.dailyPoints.day || checked >= Date.parse(a.dailyPoints.checkedAt))
                    a.dailyPoints = point
            } else if (point?.day && a.dailyPoints && point.day !== a.dailyPoints.day) a.dailyPoints = null
            for (const [key, value] of Object.entries(item.workers || {})) {
                if (!requiredWorkers.includes(key)) continue
                if (strongWorker(value) || !strongWorker(a.workers[key])) a.workers[key] = value
            }
            a.creditUnconfirmed.push(...(item.creditUnconfirmed || []))
            for (const confirmed of item.creditConfirmed || [])
                a.creditUnconfirmed = a.creditUnconfirmed.filter(
                    v => v.worker !== confirmed.worker || v.offer !== confirmed.offer
                )
            for (const warning of a.creditUnconfirmed)
                if (a.workers[warning.worker])
                    a.workers[warning.worker] = {
                        status: 'unknown',
                        reason: '积分到账仍未确认；不能把下一轮跳过已完成活动当作到账证明',
                        strong: true
                    }
            a.finished = report.finished && item.ended && !item.fatal
            accounts.set(item.id, a)
        }
    }
    if (!accounts.size)
        accounts.set('__unidentified__', {
            id: '__unidentified__',
            gained: 0,
            gainsKnown: false,
            balance: null,
            balanceAttempt: null,
            finished: false,
            workers: Object.fromEntries(
                requiredWorkers.map(k => [k, { status: 'unknown', reason: '没有可读取的运行报告' }])
            )
        })
    const values = [...accounts.values()]
    const retryWorkers = requiredWorkers.filter(key => values.some(a => !resolved.has(a.workers[key]?.status)))
    const unidentified = values.some(a => a.id === '__unidentified__')
    const needsFullRetry = unidentified || (!values.length && !reports.length)
    return {
        accounts: values,
        latestAttempt: latest,
        retryWorkers: needsFullRetry ? requiredWorkers : retryWorkers,
        complete: !needsFullRetry && retryWorkers.length === 0
    }
}

function formatDuration(timing) {
    const start = Date.parse(timing?.startedAt),
        end = Date.parse(timing?.endedAt)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return '未能读取（历史记录缺少起止时间）'
    const idle = Number(timing?.idleDurationMs ?? 0)
    const seconds = Math.floor(
        (end - start - (Number.isFinite(idle) && idle >= 0 ? Math.min(idle, end - start) : 0)) / 1000
    )
    const h = Math.floor(seconds / 3600),
        m = Math.floor((seconds % 3600) / 60),
        s = seconds % 60
    return `${h ? `${h} 小时 ` : ''}${h || m ? `${m} 分 ` : ''}${s} 秒`
}

function formatNotice(result, day, attempts, timing) {
    const a = result.accounts[0] // Notification deliberately shows just the primary account.
    const groups = []
    for (const [key, value] of Object.entries(a.workers)) {
        if (key === 'doMobileSearch' || key === 'doDesktopSearch') continue
        groups.push({ name: names[key], ...value })
    }
    const search = ['doDesktopSearch', 'doMobileSearch']
        .filter(k => a.workers[k])
        .map(k => ({ name: names[k], ...a.workers[k] }))
    if (search.length) {
        const status = ['pending', 'unknown', 'deferred', 'complete', 'notApplicable'].find(s =>
            search.some(v => v.status === s)
        )
        groups.push({ name: '搜索', status, reason: search.map(v => `${v.name}：${v.reason}`).join('；') })
    }
    const complete = groups.filter(g => g.status === 'complete')
    const pending = groups.filter(g => g.status === 'pending' || g.status === 'unknown')
    const inactive = groups.filter(g => g.status === 'notApplicable' || g.status === 'deferred')
    const status = result.complete ? '本次可执行任务已核实' : '仍有任务未完成或无法确认'
    const fmt = n => n.toLocaleString('zh-CN')
    const gained = a.gainsKnown
        ? `${a.gained >= 0 ? '+' : ''}${fmt(a.gained)} 分`
        : `${a.gained ? `已确认 ${a.gained >= 0 ? '+' : ''}${fmt(a.gained)} 分；` : ''}部分轮次无法读取`
    const balance =
        a.balance === null
            ? '未能读取（不按 0 分显示）'
            : `${fmt(a.balance)} 分${a.balanceAttempt < result.latestAttempt ? `（第 ${a.balanceAttempt} 轮最后确认）` : ''}`
    const daily =
        a.dailyPoints?.day === day && a.dailyPoints.earned !== null
            ? `${fmt(a.dailyPoints.earned)} 分`
            : '未能读取官网当日总数'
    const lines = [
        '**Microsoft Rewards 运行报告**',
        '',
        `- **结果：** ${status}`,
        `- **日期：** ${day}`,
        `- **运行次数：** ${attempts} / 3`,
        `- **总任务时长：** ${formatDuration(timing)}`,
        '',
        '**积分概况**',
        `- 今日累计获得：${daily}`,
        `- 脚本运行期间新增：${gained}`,
        `- 当前积分：${balance}`,
        '',
        `**已确认完成：${complete.length} 类**`,
        ...complete.map(g => `- ${g.name}`)
    ]
    if (pending.length) lines.push('', '**未完成 / 未确认**', ...pending.map(g => `- ${g.name}：${g.reason}`))
    if (inactive.length) lines.push('', '**无需重跑 / 暂缓**', ...inactive.map(g => `- ${g.name}：${g.reason}`))
    return {
        title: `Microsoft Rewards：${result.complete ? '运行结束' : '仍有未完成项'}`,
        body: lines.join('\n'),
        complete: result.complete,
        retryWorkers: result.retryWorkers
    }
}

module.exports = { parseAttempt, mergeReports, formatNotice, formatDuration, names }
if (require.main === module) {
    const [command, ...args] = process.argv.slice(2)
    const arg = name => {
        const i = args.indexOf(name)
        return i < 0 ? undefined : args[i + 1]
    }
    const writeAtomic = (file, value) => {
        const tmp = file + '.tmp'
        fs.writeFileSync(tmp, JSON.stringify(value))
        fs.renameSync(tmp, file)
    }
    if (command === 'attempt') {
        const report = parseAttempt(fs.readFileSync(arg('--log'), 'utf8'), {
            attempt: Number(arg('--attempt')),
            exitCode: Number(arg('--exit')),
            workers: arg('--workers') === '-' ? [] : arg('--workers').split(',')
        })
        writeAtomic(arg('--out'), report)
    } else if (command === 'summary') {
        const dir = arg('--dir'),
            day = arg('--day')
        const required = arg('--workers') === '-' ? [] : arg('--workers').split(',')
        const reports = fs
            .readdirSync(dir)
            .filter(f => new RegExp('^' + day + '-attempt-\\d+\\.json$').test(f))
            .map(f => {
                try {
                    return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, ''))
                } catch {
                    return parseAttempt('', {
                        attempt: Number(/attempt-(\d+)/.exec(f)[1]),
                        exitCode: -5,
                        workers: required
                    })
                }
            })
        const merged = mergeReports(reports, required)
        writeAtomic(
            arg('--out'),
            formatNotice(merged, day, Number(arg('--attempts')), {
                startedAt: arg('--started'),
                endedAt: arg('--ended'),
                idleDurationMs: arg('--idle-ms')
            })
        )
    } else {
        console.error('Unknown report command')
        process.exitCode = 1
    }
}
