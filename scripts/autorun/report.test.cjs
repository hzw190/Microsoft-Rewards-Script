const test = require('node:test')
const assert = require('node:assert/strict')
const { parseAttempt, mergeReports, formatNotice, formatDuration } = require('./report.cjs')
const { applyAutorunRuntime } = require('../../dist/config/AutorunRuntime.js')
const { verifyAutorunTasks } = require('../../dist/rewards/AutorunVerification.js')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const row = (tag, message, platform = 'MAIN', second = 1, level = 'INFO') =>
    `[2026/10/13 04:00:${String(second).padStart(2, '0')}] [primary] [${level}] ${platform} [${tag}] ${message}`
const end = (gain = 0, balance = 4478) =>
    [
        row('ACCOUNT-END', `账户完成 | 获得积分=${gain} | 原余额=${balance - gain} | 现余额=${balance}`, 'MAIN', 57),
        row('RUN-END', '全部账户完成', 'MAIN', 58)
    ].join('\n')
const proof = workers => row('AUTORUN-VERIFY', JSON.stringify({ workers }), 'MAIN', 50)
const parse = (body, workers = ['doDailySet'], attempt = 1) => parseAttempt(body, { workers, attempt, exitCode: 0 })

test('search report identifies which platform is pending and which has no quota', () => {
    const workers = ['doDesktopSearch', 'doMobileSearch']
    const checks = {
        doDesktopSearch: { status: 'pending', reason: '服务端剩余额度=60' },
        doMobileSearch: { status: 'notApplicable', reason: '当前账户没有该搜索额度' }
    }
    const merged = mergeReports([parse(proof(checks) + '\n' + end(), workers)], workers)
    assert.deepEqual(merged.retryWorkers, ['doDesktopSearch'])
    assert.match(
        formatNotice(merged, '2026-10-21', 1).body,
        /搜索：桌面搜索：服务端剩余额度=60；移动搜索：当前账户没有该搜索额度/
    )
    checks.doDesktopSearch = { status: 'complete', reason: '服务端剩余额度=0' }
    const done = mergeReports([parse(proof(checks) + '\n' + end(), workers)], workers)
    assert.equal(done.complete, true)
    assert.deepEqual(done.retryWorkers, [])
})

test('official daily income includes manual points, survives redemption and is not added across retries', () => {
    const daily = earned =>
        row(
            'DAILY-POINTS',
            JSON.stringify({
                day: '2026-10-20',
                earned,
                source: 'rewards-earn-pointsCounters',
                checkedAt: '2026-10-20T15:00:00Z'
            })
        )
    const first = parse(daily(140) + '\n' + end(130, 5685), [], 1)
    // A redemption can decrease the balance while the earned total still increases.
    const second = parse(daily(145) + '\n' + end(-985, 4700), [], 2)
    const merged = mergeReports([first, second], [])
    assert.equal(merged.accounts[0].dailyPoints.earned, 145)
    const body = formatNotice(merged, '2026-10-20', 2).body
    assert.match(body, /今日累计获得：145 分\n/)
    assert.doesNotMatch(body, /含手动和脚本|官网截至/)
    assert.match(body, /脚本运行期间新增：-855 分/)
    assert.match(body, /当前积分：4,700 分/)
    assert.doesNotMatch(formatNotice(merged, '2026-10-19', 2).body, /今日累计获得：145/)
})

test('wrong-day, missing and invalid daily totals are never replaced by run gains or zero', () => {
    for (const earned of [null, -1, '145']) {
        const r = parse(
            row(
                'DAILY-POINTS',
                JSON.stringify({
                    day: '2026-10-20',
                    earned,
                    source: 'rewards-earn-pointsCounters',
                    checkedAt: '2026-10-20T15:00:00Z'
                })
            ) +
                '\n' +
                end(5),
            []
        )
        assert.match(formatNotice(mergeReports([r], []), '2026-10-20', 1).body, /今日累计获得：未能读取官网当日总数/)
    }
    const invalid = parse(
        row(
            'DAILY-POINTS',
            JSON.stringify({
                day: '2026-10-20',
                earned: 145,
                source: 'rewards-earn-pointsCounters',
                checkedAt: '2026-10-20T16:00:01Z'
            })
        ) +
            '\n' +
            end(5),
        []
    )
    assert.equal(invalid.accounts[0].dailyPoints.earned, null)
    const old = parse(
        row(
            'DAILY-POINTS',
            JSON.stringify({
                day: '2026-10-20',
                earned: 145,
                source: 'rewards-earn-pointsCounters',
                checkedAt: '2026-10-20T15:00:00Z'
            })
        ) +
            '\n' +
            end(5),
        [],
        1
    )
    assert.equal(mergeReports([old, parse(end(5), [], 2)], []).accounts[0].dailyPoints.earned, 145)
})

test('interrupted final search retry retains the official panel value and its original check time', () => {
    const daily = (day, earned, checkedAt) =>
        row('DAILY-POINTS', JSON.stringify({ day, earned, source: 'rewards-earn-pointsCounters', checkedAt }))
    const workers = ['doDesktopSearch']
    const first = parse(daily('2026-10-21', 3, '2026-10-21T15:55:09.641Z') + '\n' + end(79, 5890), workers, 2)
    const interrupted = parseAttempt(row('SEARCH-MANAGER', '桌面端：run (0/60, missing 60)'), {
        workers,
        attempt: 3,
        exitCode: -3
    })
    const merged = mergeReports([first, interrupted], workers)
    assert.match(formatNotice(merged, '2026-10-21', 3).body, /今日累计获得：3 分\n/)
    assert.equal(merged.accounts[0].dailyPoints.checkedAt, '2026-10-21T15:55:09.641Z')
    assert.equal(merged.complete, false)
    assert.match(formatNotice(merged, '2026-10-22', 3).body, /今日累计获得：未能读取官网当日总数/)
    const failedRead = parse(daily('2026-10-21', null, '2026-10-21T15:59:00Z') + '\n' + end(0, 5890), workers, 3)
    assert.equal(mergeReports([first, failedRead], workers).accounts[0].dailyPoints.earned, 3)
    const nextDay = parse(daily('2026-10-22', null, '2026-10-21T16:01:00Z') + '\n' + end(0, 5890), workers, 3)
    assert.equal(mergeReports([first, nextDay], workers).accounts[0].dailyPoints, null)
})

test('late-offer catch-up preserves gains and reports seven categories after the extra five points', () => {
    const workers = [
        'doDailySet',
        'doClaimBonusPoints',
        'doMorePromotions',
        'doAppPromotions',
        'doDailyCheckIn',
        'doReadToEarn',
        'doDesktopSearch'
    ]
    const morning = Object.fromEntries(
        workers.map(key => [
            key,
            { status: key === 'doMorePromotions' ? 'notApplicable' : 'complete', reason: '早晨核实' }
        ])
    )
    const first = parse(proof(morning) + '\n' + end(222, 5510), workers, 1)
    const second = parse(
        row(
            'URL-REWARD',
            'UrlReward领取成功 | offerId=puzzle | completed=true | pointsGained=5 | currentBalance=5515'
        ) +
            '\n' +
            proof({ doMorePromotions: { status: 'complete', reason: '网页已核实=5/5 分' } }) +
            '\n' +
            end(5, 5515),
        ['doMorePromotions'],
        2
    )
    const result = mergeReports([first, second], workers),
        notice = formatNotice(result, '2026-10-19', 2)
    assert.equal(notice.complete, true)
    assert.deepEqual(notice.retryWorkers, [])
    assert.match(notice.body, /已确认完成：7 类/)
    assert.match(notice.body, /\+227 分/)
    assert.match(notice.body, /5,515 分/)
})

test('late-offer duration excludes the hours after the finished morning run', () => {
    assert.equal(
        formatDuration({
            startedAt: '2026-10-19T00:00:00Z',
            endedAt: '2026-10-19T04:30:00Z',
            idleDurationMs: 4 * 60 * 60 * 1000
        }),
        '30 分 0 秒'
    )
})

test('ads-only UrlReward proof is notApplicable, keeps six completed categories and needs no retries', () => {
    const completed = Object.fromEntries(
        [
            'doDailySet',
            'doClaimBonusPoints',
            'doAppPromotions',
            'doDailyCheckIn',
            'doReadToEarn',
            'doDesktopSearch'
        ].map(key => [key, { status: 'complete' }])
    )
    const workers = [...Object.keys(completed), 'doMorePromotions']
    const body =
        row('URL-REWARD', 'UrlReward领取失败 | 无法唯一定位活动卡片', 'MOBILE', 2, 'ERROR') +
        '\n' +
        proof({
            ...completed,
            doMorePromotions: { status: 'notApplicable', reason: '网页已核实=0/0 分；仅有 3 项非积分推广' }
        }) +
        '\n' +
        end(125, 5278)
    const result = mergeReports([parse(body, workers)], workers),
        notice = formatNotice(result, '2026-10-18', 1)
    assert.equal(notice.complete, true)
    assert.deepEqual(notice.retryWorkers, [])
    assert.match(notice.body, /已确认完成：6 类/)
    assert.match(notice.body, /无需重跑 \/ 暂缓[\s\S]*更多推广 \/ UrlReward：网页已核实=0\/0 分/)
    assert.doesNotMatch(notice.body, /未完成 \/ 未确认/)
    assert.match(notice.body, /\+125 分/)
    assert.match(notice.body, /5,278 分/)
})

test('standalone ads-only proof survives partial dashboards, but never erases unconfirmed point credit', () => {
    const body =
        row('GET-DASHBOARD-DATA', '使用 Bing flyout 部分仪表板') +
        '\n' +
        row('WEB-PROMOTIONS-VERIFY', 'notApplicable | 网页已核实=0/0 分；仅有非积分广告') +
        '\n' +
        end()
    const report = parse(body, ['doMorePromotions'])
    assert.equal(report.accounts[0].workers.doMorePromotions.status, 'notApplicable')
    assert.equal(mergeReports([report], report.workers).complete, true)
    const uncredited = parse(
        row('URL-REWARD', 'UrlReward已完成，但尚未确认积分到账 | offerId=uncredited') + '\n' + body,
        ['doMorePromotions']
    )
    assert.equal(mergeReports([uncredited, report], report.workers).complete, false)
})

test('PunchCard final cross-day proof removes futile retries and appears in the deferred notice section', () => {
    const log =
        row('PUNCHCARD', '任务 "万圣节" 已完成 | 已上报=1 | pointsGained=0') +
        '\n' +
        proof({ doPunchCards: { status: 'deferred', reason: '万圣节：5/6 项完成；跨天搜索=2/5 天' } }) +
        '\n' +
        end()
    const report = parse(log, ['doPunchCards'])
    const notice = formatNotice(mergeReports([report], report.workers), '2026-10-17', 1)
    assert.equal(notice.complete, true)
    assert.deepEqual(notice.retryWorkers, [])
    assert.match(notice.body, /无需重跑 \/ 暂缓[\s\S]*PunchCard：万圣节：5\/6/)
    assert.doesNotMatch(notice.body, /未完成 \/ 未确认/)
})
test('accepted PunchCard request and legacy completed message alone are not proof', () => {
    const report = parse(
        row('PUNCHCARD', '已上报子任务 | 状态=200 | 已确认=true | pointsGained=0') +
            '\n' +
            row('PUNCHCARD', '任务 "万圣节" 已完成 | 已上报=1') +
            '\n' +
            end(),
        ['doPunchCards']
    )
    assert.equal(report.accounts[0].workers.doPunchCards.status, 'unknown')
})
test('final complete inventory resolves earlier PunchCard request failure', () => {
    const report = parse(
        row('PUNCHCARD', '上报失败', 'MOBILE', 2, 'ERROR') +
            '\n' +
            proof({ doPunchCards: { status: 'deferred', reason: '5/6；2/5 天' } }) +
            '\n' +
            end(),
        ['doPunchCards']
    )
    assert.equal(report.accounts[0].workers.doPunchCards.status, 'deferred')
})

test('missing or garbled balance never becomes zero', () => {
    const r = parse(row('RUN-END', '乱码数据'))
    const body = formatNotice(mergeReports([r], ['doDailySet']), '2026-10-13', 1).body
    assert.match(body, /当前积分：未能读取/)
    assert.doesNotMatch(body, /当前积分：0 分/)
    assert.equal(r.finished, false)
})
test('retry only pending workers, not all tags seen in the log', () => {
    const r = parse(
        proof({
            doDailySet: { status: 'complete', reason: '完成' },
            doReadToEarn: { status: 'pending', reason: '剩余' }
        }) +
            '\n' +
            end(),
        ['doDailySet', 'doReadToEarn']
    )
    assert.deepEqual(mergeReports([r], r.workers).retryWorkers, ['doReadToEarn'])
})
test('sum all rounds while retaining previously completed categories and latest account balance', () => {
    const r1 = parse(
        proof({ doDailySet: { status: 'complete' }, doReadToEarn: { status: 'pending' } }) + '\n' + end(10, 100),
        ['doDailySet', 'doReadToEarn']
    )
    const r2 = parse(proof({ doReadToEarn: { status: 'complete' } }) + '\n' + end(5, 105), ['doReadToEarn'], 2)
    const merged = mergeReports([r1, r2], ['doDailySet', 'doReadToEarn'])
    const notice = formatNotice(merged, '2026-10-13', 2)
    assert.equal(merged.complete, true)
    assert.match(notice.body, /脚本运行期间新增：\+15 分/)
    assert.match(notice.body, /当前积分：105 分/)
    assert.match(notice.body, /已确认完成：2 类/)
})

test('interrupted first round retains 50 credited points and combines with the 30-point retry', () => {
    const rewards = [
        row('URL-REWARD', '每日活动领取成功 | offerId=d1 | completed=true | pointsGained=10 | currentBalance=5970'),
        row('URL-REWARD', '每日活动领取成功 | offerId=d2 | completed=true | pointsGained=10 | currentBalance=5980'),
        row('URL-REWARD', '每日活动领取成功 | offerId=d3 | completed=true | pointsGained=10 | currentBalance=5990'),
        row(
            'URL-REWARD',
            'UrlReward领取成功 | offerId=promotion | completed=true | pointsGained=5 | currentBalance=5995'
        ),
        row('DAILY-CHECK-IN', 'Bing App 连续签到请求积分已到账 | pointsGained=15 | currentBalance=6010'),
        row('FLOW', '移动端流程失败', 'MOBILE', 55, 'ERROR'),
        row('RUN-END', '全部账户完成 | 获得积分=0 | 原余额=0 | 现余额=0', 'MAIN', 58)
    ]
    const first = parse(rewards.join('\n'))
    assert.equal(first.finished, false)
    assert.equal(first.accounts[0].ended, false)
    assert.equal(first.accounts[0].gained, 50)
    assert.equal(first.accounts[0].initial, 5960)
    assert.equal(first.accounts[0].balance, 6010)
    const second = parse(proof({ doDailySet: { status: 'complete' } }) + '\n' + end(30, 6040), ['doDailySet'], 2)
    const merged = mergeReports([first, second], ['doDailySet'])
    assert.equal(merged.complete, true)
    assert.equal(merged.accounts[0].gained, 80)
    assert.match(formatNotice(merged, '2026-10-22', 2).body, /脚本运行期间新增：\+80 分\n/)
    assert.doesNotMatch(formatNotice(merged, '2026-10-22', 2).body, /部分轮次无法读取/)
    assert.equal(parse(rewards.concat(rewards).join('\n')).accounts[0].gained, 50)
    assert.equal(parse(rewards.join('\n') + '\n' + end(50, 6010)).accounts[0].gained, 50)
})

test('uncredited requests and gaps in an interrupted wallet ledger remain unknown', () => {
    const credit = balance =>
        row('URL-REWARD', `每日活动领取成功 | completed=true | pointsGained=10 | currentBalance=${balance}`)
    assert.equal(parse(credit(100) + '\n' + credit(120)).accounts[0].gained, null)
    assert.equal(parse(row('ACCOUNT-BALANCE', 'initialBalance=80') + '\n' + credit(100)).accounts[0].gained, null)
    for (const message of [
        '每日活动领取成功 | completed=false | pointsGained=10 | currentBalance=100',
        '每日活动领取失败 | completed=true | pointsGained=10 | currentBalance=100',
        '每日活动领取成功 | completed=true | pointsGained=10 | currentBalance=bad'
    ]) {
        assert.equal(parse(row('URL-REWARD', message)).accounts[0].gained, null)
    }
})
test('read completion after actually reading and unfinished reading are distinguished', () => {
    assert.equal(
        parse(row('READ-TO-EARN', '读文赚积分已完成') + '\n' + end(), ['doReadToEarn']).accounts[0].workers.doReadToEarn
            .status,
        'complete'
    )
    assert.equal(
        parse(row('READ-TO-EARN', '读文赚积分本轮结束，仍有未确认任务') + '\n' + end(), ['doReadToEarn']).accounts[0]
            .workers.doReadToEarn.status,
        'pending'
    )
})
test('daily search bonus logs and final verification map to its worker', () => {
    const workers = ['doDailySearchBonus']
    const complete = parse(
        row('DAILY-SEARCH-BONUS', '壁纸应用专属搜索奖励已领取，跳过 | 进度=30/30') + '\n' + end(),
        workers
    )
    assert.equal(complete.accounts[0].workers.doDailySearchBonus.status, 'complete')
    const legacyComplete = parse(
        row('DAILY-SEARCH-BONUS', '每日搜索奖励已领取，跳过 | 进度=30/30') + '\n' + end(),
        workers
    )
    assert.equal(legacyComplete.accounts[0].workers.doDailySearchBonus.status, 'complete')
    const pending = parse(
        row('DAILY-SEARCH-BONUS', '壁纸应用专属搜索奖励未到账 | outcome=Confirmed | returnedPoints=0 | 进度=0/30') +
            '\n' +
            end(),
        workers
    )
    assert.equal(pending.accounts[0].workers.doDailySearchBonus.status, 'pending')
    const notApplicable = parse(
        row('DAILY-SEARCH-BONUS', '当前账户没有壁纸应用专属搜索奖励（壁纸 Widget）') + '\n' + end(),
        workers
    )
    assert.equal(notApplicable.accounts[0].workers.doDailySearchBonus.status, 'notApplicable')
    const verified = mergeReports(
        [
            parse(
                proof({ doDailySearchBonus: { status: 'complete', reason: '壁纸应用专属搜索奖励已核实：30/30' } }) +
                    '\n' +
                    end(30),
                workers
            )
        ],
        workers
    )
    assert.match(formatNotice(verified, '2026-10-21', 1).body, /壁纸应用专属搜索奖励/)
})
test('rewards app search bonus logs and final verification map to its worker', () => {
    const workers = ['doRewardsAppSearchBonus']
    const complete = parse(
        row('REWARDS-APP-BONUS', 'rewards应用专属搜索奖励已完成 | offerId=WW_pcchild5 | title="梦幻海岛天堂"') +
            '\n' +
            end(),
        workers
    )
    assert.equal(complete.accounts[0].workers.doRewardsAppSearchBonus.status, 'complete')
    const noPending = parse(
        row('REWARDS-APP-BONUS', 'rewards应用专属搜索奖励没有已解锁待办 | offerId=WW_pcparent | 未完成=4') +
            '\n' +
            end(),
        workers
    )
    assert.equal(noPending.accounts[0].workers.doRewardsAppSearchBonus.status, 'complete')
    const pending = parse(
        row('REWARDS-APP-BONUS', 'rewards应用专属搜索奖励未确认完成 | offerId=WW_pcchild5') + '\n' + end(),
        workers
    )
    assert.equal(pending.accounts[0].workers.doRewardsAppSearchBonus.status, 'pending')
    const verified = mergeReports(
        [
            parse(
                proof({
                    doRewardsAppSearchBonus: {
                        status: 'complete',
                        reason: 'rewards应用专属搜索奖励今日已解锁项已完成，剩余 3 项待后续解锁'
                    }
                }) +
                    '\n' +
                    end(10),
                workers
            )
        ],
        workers
    )
    assert.match(formatNotice(verified, '2026-10-21', 1).body, /rewards应用专属搜索奖励/)
})
test('explore on Outlook logs and final verification map to its worker', () => {
    const workers = ['doOutlookExplore']
    const complete = parse(
        row('OUTLOOK-EXPLORE', '在 Outlook 中探索任务已完成 | 进度=30/30 | 本次点击=3 | 积分=30') + '\n' + end(),
        workers
    )
    assert.equal(complete.accounts[0].workers.doOutlookExplore.status, 'complete')
    const todayComplete = parse(
        row('OUTLOOK-EXPLORE', '在 Outlook 中探索任务今日已完成，跳过 | 进度=30/30') + '\n' + end(),
        workers
    )
    assert.equal(todayComplete.accounts[0].workers.doOutlookExplore.status, 'complete')
    const notApplicable = parse(row('OUTLOOK-EXPLORE', '当前没有在 Outlook 中探索的任务') + '\n' + end(), workers)
    assert.equal(notApplicable.accounts[0].workers.doOutlookExplore.status, 'notApplicable')
    const pending = parse(
        row('OUTLOOK-EXPLORE', '在 Outlook 中探索任务未确认完成 | 进度=10/30 | 本次点击=2', 'MAIN', 2, 'WARN') +
            '\n' +
            end(),
        workers
    )
    assert.equal(pending.accounts[0].workers.doOutlookExplore.status, 'pending')
    const verified = mergeReports(
        [
            parse(
                proof({ doOutlookExplore: { status: 'complete', reason: '在 Outlook 中探索任务已核实：30/30' } }) +
                    '\n' +
                    end(30),
                workers
            )
        ],
        workers
    )
    assert.match(formatNotice(verified, '2026-10-21', 1).body, /在 Outlook 中探索/)
})
test('processing finished or zero-point check-in are not proof of completion', () => {
    const r = parse(
        row('APP-PROMOTIONS', '应用推广项目处理完毕') +
            '\n' +
            row('DAILY-CHECK-IN', '每日签到完成但未获得积分 | pointsGained=0') +
            '\n' +
            end(),
        ['doAppPromotions', 'doDailyCheckIn']
    )
    assert.equal(r.accounts[0].workers.doAppPromotions.status, 'unknown')
    assert.equal(r.accounts[0].workers.doDailyCheckIn.status, 'unknown')
    const current = parse(
        row('DAILY-CHECK-IN', '每日签到未确认获得积分 | status=200 | pointsGained=0') + '\n' + end(),
        ['doDailyCheckIn']
    )
    assert.equal(current.accounts[0].workers.doDailyCheckIn.status, 'unknown')
})
test('partial flyout cannot establish all daily or more promotions completed', () => {
    const r = parse(
        row('DAILY-SET', '所有每日任务已完成') +
            '\n' +
            row('GET-DASHBOARD-DATA', '使用 Bing flyout 部分仪表板') +
            '\n' +
            end()
    )
    assert.equal(r.accounts[0].workers.doDailySet.status, 'unknown')
})
test('final proof supersedes a transient early URL warning even when stdout/stderr appended out of order', () => {
    const text =
        proof({ doMorePromotions: { status: 'complete', reason: '复核完成' } }) +
        '\n' +
        end() +
        '\n' +
        row('URL-REWARD', 'UrlReward领取失败', 'MOBILE', 3, 'WARN')
    assert.equal(parse(text, ['doMorePromotions']).accounts[0].workers.doMorePromotions.status, 'complete')
})
test('failed account is not successful merely because RUN-END is printed', () => {
    const r = parse(row('ACCOUNT-ERROR', '失败') + '\n' + end())
    assert.equal(r.finished, false)
})
test('no eligible punchcard tasks are separate from completion; raw parent counts do not count as failures', () => {
    const r = parse(
        row('REACT-PARSE', '父任务=2 | 未完成=2') + '\n' + row('PUNCHCARD', '没有可执行的任务') + '\n' + end(),
        ['doPunchCards']
    )
    const notice = formatNotice(mergeReports([r], ['doPunchCards']), '2026-10-13', 1)
    assert.equal(notice.complete, true)
    assert.match(notice.body, /已确认完成：0 类/)
    assert.match(notice.body, /无需重跑/)
})
test('recovered run failure retains last confirmed balance and never repeats gains in totals', () => {
    const r1 = parse(proof({ doDailySet: { status: 'pending' } }) + '\n' + end(10, 4478))
    const r2 = parseAttempt('', { workers: ['doDailySet'], attempt: 2, exitCode: -2 })
    const body = formatNotice(mergeReports([r1, r2], ['doDailySet']), '2026-10-13', 2).body
    assert.match(body, /4,478 分（第 1 轮最后确认）/)
    assert.match(body, /部分轮次无法读取/)
})

test('weak dashboard-failure unknown does not replace earlier completed or pending proof', () => {
    const workers = ['doDailySet', 'doReadToEarn']
    const done = parse(
        proof({ doDailySet: { status: 'complete' }, doReadToEarn: { status: 'complete' } }) + '\n' + end(),
        workers,
        1
    )
    const dashboardFailure = parse(
        row('GET-DASHBOARD-DATA', '获取仪表板数据失败（主接口与 Bing flyout 兜底均失败）', 'MOBILE', 2, 'ERROR') +
            '\n' +
            row('FLOW', '账户流程失败', 'MOBILE', 3, 'ERROR'),
        workers,
        2
    )
    const doneMerged = mergeReports([done, dashboardFailure], workers)
    assert.equal(doneMerged.accounts[0].workers.doDailySet.status, 'complete')
    assert.equal(doneMerged.accounts[0].workers.doReadToEarn.status, 'complete')
    assert.deepEqual(doneMerged.retryWorkers, [])
    assert.equal(doneMerged.complete, true)

    const stillPending = parse(
        proof({ doDailySet: { status: 'pending', reason: '服务端剩余额度=60' } }) + '\n' + end(),
        ['doDailySet'],
        1
    )
    const pendingMerged = mergeReports([stillPending, dashboardFailure], ['doDailySet'])
    assert.equal(pendingMerged.accounts[0].workers.doDailySet.status, 'pending')
    assert.deepEqual(pendingMerged.retryWorkers, ['doDailySet'])
})

test('unconfirmed credit and interrupted rounds keep only unproven work retryable', () => {
    const workers = ['doDailySet', 'doReadToEarn']
    const first = parse(proof({ doDailySet: { status: 'complete' } }) + '\n' + end(), workers, 1)
    const interrupted = parseAttempt(row('URL-REWARD', '每日活动已完成，但尚未确认积分到账 | offerId=daily1'), {
        workers,
        attempt: 2,
        exitCode: -2
    })
    const merged = mergeReports([first, interrupted], workers)
    assert.equal(merged.accounts[0].workers.doDailySet.status, 'unknown')
    assert.equal(merged.accounts[0].workers.doReadToEarn.status, 'unknown')
    assert.deepEqual(merged.retryWorkers, workers)
    assert.equal(merged.complete, false)
})
test('single-account notification never sums another account balance', () => {
    const r = parse(
        proof({ doDailySet: { status: 'complete' } }) +
            '\n' +
            end(10, 100) +
            '\n' +
            end(20, 200).replaceAll('[primary]', '[secondary]')
    )
    const body = formatNotice(mergeReports([r], ['doDailySet']), '2026-10-13', 1).body
    assert.match(body, /当前积分：100 分/)
    assert.doesNotMatch(body, /300 分|账户数|账户合计/)
})
test('metadata stays separate Markdown list rows and negative values do not get a double sign', () => {
    const r = parse(proof({ doDailySet: { status: 'complete' } }) + '\n' + end(-5, 100))
    const body = formatNotice(mergeReports([r], r.workers), '2026-10-13', 1).body
    assert.match(body, /- \*\*结果：\*\*[^\n]+\n- \*\*日期：\*\*[^\n]+\n- \*\*运行次数：\*\*/)
    assert.doesNotMatch(body, /\+-/)
})
test('autorun selection is honored in memory and browser is headless without modifying desktop settings', () => {
    const config = {
        headless: false,
        workers: { doReadToEarn: true, doDailySet: true, doBonusSearches: false },
        consoleLogFilter: { enabled: true },
        ensureStreakProtection: true,
        experimental: { blockMedia: true }
    }
    const result = applyAutorunRuntime(config, {
        REWARDS_AUTORUN: '1',
        REWARDS_AUTORUN_WORKERS: '["doReadToEarn","doBonusSearches"]'
    })
    assert.equal(result.headless, true)
    assert.equal(result.workers.doDailySet, false)
    assert.equal(result.workers.doReadToEarn, true)
    assert.equal(result.workers.doBonusSearches, false)
    assert.equal(config.headless, false)
    assert.equal(config.workers.doDailySet, true)
    assert.equal(config.consoleLogFilter.enabled, true)
    assert.equal(result.ensureStreakProtection, false)
    assert.equal(result.experimental.blockMedia, true)
    assert.equal(config.experimental.blockMedia, true)
    assert.throws(() => applyAutorunRuntime(config, { REWARDS_AUTORUN: '1', REWARDS_AUTORUN_WORKERS: '["bogus"]' }))
})
test('live check-in proof needs same full calendar date; app no-points log does not replace server status', async () => {
    const saved = process.env.REWARDS_AUTORUN
    process.env.REWARDS_AUTORUN = '1'
    try {
        let result
        const today = new Date().toISOString()
        let appDashboard = {
            code: 0,
            response: { promotions: [{ attributes: { type: 'checkin', last_updated: today } }] }
        }
        const bot = {
            config: { workers: { doDailyCheckIn: true } },
            accessTokens: { mobile: 'test' },
            appPlatform: { getDashboard: async () => appDashboard },
            logger: { info: (_p, _t, m) => (result = JSON.parse(m)) }
        }
        await verifyAutorunTasks(bot)
        assert.equal(result.workers.doDailyCheckIn.status, 'complete')
        appDashboard = {
            code: 0,
            response: { promotions: [{ attributes: { type: 'checkin', last_updated: '2000-01-13T00:00:00Z' } }] }
        }
        await verifyAutorunTasks(bot)
        assert.equal(result.workers.doDailyCheckIn.status, 'pending')
    } finally {
        if (saved === undefined) delete process.env.REWARDS_AUTORUN
        else process.env.REWARDS_AUTORUN = saved
    }
})
test('a completed offer alone does not erase an unconfirmed points credit across retries', () => {
    const r1 = parse(
        row('URL-REWARD', 'UrlReward已完成，但尚未确认积分到账 | offerId=offer1') +
            '\n' +
            proof({ doMorePromotions: { status: 'complete' } }) +
            '\n' +
            end(),
        ['doMorePromotions']
    )
    const r2 = parse(proof({ doMorePromotions: { status: 'complete' } }) + '\n' + end(), ['doMorePromotions'], 2)
    assert.deepEqual(mergeReports([r1, r2], ['doMorePromotions']).retryWorkers, ['doMorePromotions'])
    const r3 = parse(
        row('URL-REWARD', 'UrlReward已完成，积分到账已确认 +10积分 | offerId=offer1') +
            '\n' +
            proof({ doMorePromotions: { status: 'complete' } }) +
            '\n' +
            end(10, 4488),
        ['doMorePromotions'],
        3
    )
    assert.equal(mergeReports([r1, r2, r3], ['doMorePromotions']).complete, true)
})
test('a no-task desktop punchcard log does not hide an earlier mobile failure', () => {
    const r = parse(
        row('PUNCHCARD', '任务失败', 'MOBILE', 3, 'ERROR') +
            '\n' +
            row('PUNCHCARD', '没有可执行的任务', 'DESKTOP', 4) +
            '\n' +
            end(),
        ['doPunchCards']
    )
    assert.equal(r.accounts[0].workers.doPunchCards.status, 'unknown')
})
test('the real Node Load entry honors autorun flags without modifying config.json', () => {
    const root = path.resolve(__dirname, '../..')
    const config = path.join(root, 'config.json')
    const created = !fs.existsSync(config)
    if (created) fs.copyFileSync(path.join(root, 'config', 'config.example.json'), config)
    try {
        const before = fs.readFileSync(config)
        const child = spawnSync(
            process.execPath,
            [
                '-e',
                'const c=require("./dist/config/Load").loadConfig(); console.log(JSON.stringify({headless:c.headless,workers:c.workers}));'
            ],
            {
                cwd: root,
                encoding: 'utf8',
                env: { ...process.env, REWARDS_AUTORUN: '1', REWARDS_AUTORUN_WORKERS: '["doReadToEarn"]' }
            }
        )
        assert.equal(child.status, 0, child.stderr)
        const result = JSON.parse(child.stdout)
        assert.equal(result.headless, true)
        assert.equal(result.workers.doDailySet, false)
        assert.equal(result.workers.doReadToEarn, true)
        assert.deepEqual(fs.readFileSync(config), before)
    } finally {
        if (created) fs.rmSync(config, { force: true })
    }
})

test('importing the bot for read-only verification does not start rewards or open a browser', () => {
    const root = path.resolve(__dirname, '../..')
    const child = spawnSync(
        process.execPath,
        ['-e', 'const {createBot}=require("./dist/core/createBot.js"); console.log(typeof createBot);'],
        { cwd: root, encoding: 'utf8', timeout: 10000 }
    )
    assert.equal(child.status, 0, child.stderr)
    assert.equal(child.stdout.trim(), 'function')
})

test('notification duration covers all attempts and intervening waits on its own line', () => {
    const r = parse(proof({ doDailySet: { status: 'complete' } }) + '\n' + end())
    const body = formatNotice(mergeReports([r], r.workers), '2026-10-13', 3, {
        startedAt: '2026-10-12T20:00:00Z',
        endedAt: '2026-10-12T21:02:03Z'
    }).body
    assert.match(body, /运行次数：\*\* 3 \/ 3\n- \*\*总任务时长：\*\* 1 小时 2 分 3 秒/)
    assert.equal(formatDuration({ startedAt: '2026-10-13T04:00:00+08:00', endedAt: '2026-10-12T20:00:45Z' }), '45 秒')
    for (const timing of [
        undefined,
        {},
        { startedAt: '-', endedAt: '-' },
        { startedAt: '2026-10-13', endedAt: '2026-10-12' }
    ])
        assert.match(formatDuration(timing), /未能读取/)
})

test('first attempt overrides concurrency in memory while retries and desktop keep their settings', () => {
    const config = {
        workers: { doReadToEarn: true },
        consoleLogFilter: { enabled: true },
        searchSettings: { parallelSearching: true, clusterSearch: true },
        experimental: { blockMedia: true }
    }
    const first = applyAutorunRuntime(config, { REWARDS_AUTORUN: '1', REWARDS_AUTORUN_ATTEMPT: '1' })
    assert.equal(first.searchSettings.parallelSearching, false)
    assert.equal(first.searchSettings.clusterSearch, true)
    assert.equal(first.experimental.blockMedia, true)
    const retry = applyAutorunRuntime(config, { REWARDS_AUTORUN: '1', REWARDS_AUTORUN_ATTEMPT: '2' })
    assert.equal(retry.searchSettings.parallelSearching, true)
    assert.equal(config.searchSettings.parallelSearching, true)
    assert.equal(config.experimental.blockMedia, true)
    assert.equal(applyAutorunRuntime(config, {}), config)
})

test('more-promotions web completion removes that category from retries and preserves gains and credit safeguards', () => {
    const r = parse(
        proof({ doMorePromotions: { status: 'complete', reason: '网页已核实=40/40 分，4 项积分任务均已完成' } }) +
            '\n' +
            end(130, 4608),
        ['doMorePromotions']
    )
    const merged = mergeReports([r], ['doMorePromotions'])
    assert.deepEqual(merged.retryWorkers, [])
    assert.equal(merged.complete, true)
    const body = formatNotice(merged, '2026-10-14', 1).body
    assert.match(body, /已确认完成：1 类/)
    assert.match(body, /更多推广 \/ UrlReward/)
    assert.match(body, /\+130 分/)
    const uncredited = parse(
        row('URL-REWARD', 'UrlReward已完成，但尚未确认积分到账 | offerId=offer1') +
            '\n' +
            proof({ doMorePromotions: { status: 'complete', reason: '网页核实完成' } }) +
            '\n' +
            end(),
        ['doMorePromotions']
    )
    assert.deepEqual(mergeReports([uncredited], ['doMorePromotions']).retryWorkers, ['doMorePromotions'])
})

test('Bing App notification name and web proof do not confuse credited requests with completed check-in', () => {
    const r = parse(
        row('DAILY-CHECK-IN', 'Bing App 连续签到请求积分已到账 | pointsGained=10 | currentBalance=110') +
            '\n' +
            end(10, 110),
        ['doDailyCheckIn']
    )
    assert.equal(r.accounts[0].workers.doDailyCheckIn.status, 'unknown')
    const confirmed = parse(
        row('DAILY-CHECK-IN', 'Bing App 连续签到网页复核 | status=complete | 新版网页确认今日进度=1/1') +
            '\n' +
            end(10, 110),
        ['doDailyCheckIn']
    )
    const merged = mergeReports([confirmed], ['doDailyCheckIn'])
    assert.deepEqual(merged.retryWorkers, [])
    const body = formatNotice(merged, '2026-10-14', 1).body
    assert.match(body, /已确认完成：1 类\*\*\n- Bing App 连续签到/)
    assert.match(body, /脚本运行期间新增：\+10 分/)
    const legacy = parse(
        row('DAILY-CHECK-IN', '每日签到完成 | pointsGained=10 | currentBalance=110') + '\n' + end(10, 110),
        ['doDailyCheckIn']
    )
    assert.equal(legacy.accounts[0].workers.doDailyCheckIn.status, 'complete')
})

test('Daily Set web proof overrides partial API uncertainty, updates notification and avoids selective retries without duplicating points', () => {
    const body =
        row('GET-DASHBOARD-DATA', '使用 Bing flyout 部分仪表板') +
        '\n' +
        row('DAILY-SET', '每日任务（Daily Set）网页复核 | status=complete | 今日=3/3 项完成；所列任务总分=30') +
        '\n' +
        end(130, 4608)
    const r = parse(body, ['doDailySet'])
    assert.equal(r.accounts[0].workers.doDailySet.status, 'complete')
    const merged = mergeReports([r], ['doDailySet'])
    assert.deepEqual(merged.retryWorkers, [])
    const notice = formatNotice(merged, '2026-10-14', 1)
    assert.match(notice.body, /已确认完成：1 类\*\*\n- 每日任务（Daily Set）/)
    assert.match(notice.body, /脚本运行期间新增：\+130 分/)
    const pending = parse(
        row('DAILY-SET', '每日任务（Daily Set）网页复核 | status=pending | 今日=2/3 项完成') + '\n' + end(),
        ['doDailySet']
    )
    assert.deepEqual(mergeReports([pending], ['doDailySet']).retryWorkers, ['doDailySet'])
    const uncredited = parse(row('URL-REWARD', '每日活动已完成，但尚未确认积分到账 | offerId=daily1') + '\n' + body, [
        'doDailySet'
    ])
    assert.deepEqual(mergeReports([uncredited], ['doDailySet']).retryWorkers, ['doDailySet'])
})

test('standalone more-promotions web proof survives partial API logs without final verification and preserves credit warnings', () => {
    const body =
        row('GET-DASHBOARD-DATA', '使用 Bing flyout 部分仪表板') +
        '\n' +
        row('WEB-PROMOTIONS-VERIFY', 'complete | 网页已核实=40/40 分，4 项积分任务均已完成') +
        '\n' +
        end(130, 4608)
    const r = parse(body, ['doMorePromotions'])
    const merged = mergeReports([r], r.workers)
    assert.equal(merged.complete, true)
    assert.deepEqual(merged.retryWorkers, [])
    const notice = formatNotice(merged, '2026-10-14', 1)
    assert.match(notice.body, /已确认完成：1 类/)
    assert.match(notice.body, /脚本运行期间新增：\+130 分/)
    const uncredited = parse(row('URL-REWARD', 'UrlReward已完成，但尚未确认积分到账 | offerId=more1') + '\n' + body, [
        'doMorePromotions'
    ])
    assert.equal(uncredited.accounts[0].workers.doMorePromotions.status, 'unknown')
    const next = parse(body, ['doMorePromotions'], 2)
    assert.deepEqual(mergeReports([uncredited, next], ['doMorePromotions']).retryWorkers, ['doMorePromotions'])
})

test('standalone more-promotions web pending and invalid results never become completed', () => {
    for (const status of ['pending', 'unknown', 'garbled']) {
        const r = parse(
            row('GET-DASHBOARD-DATA', '使用 Bing flyout 部分仪表板') +
                '\n' +
                row('WEB-PROMOTIONS-VERIFY', status + ' | 网页状态') +
                '\n' +
                end(),
            ['doMorePromotions']
        )
        assert.equal(r.accounts[0].workers.doMorePromotions.status, status === 'garbled' ? 'unknown' : status)
        assert.deepEqual(mergeReports([r], r.workers).retryWorkers, ['doMorePromotions'])
    }
})

test('actual URL reward success logs reconcile prior unconfirmed credit for only the matching offer', () => {
    for (const [label, key] of [
        ['每日活动', 'doDailySet'],
        ['UrlReward', 'doMorePromotions']
    ]) {
        const first = parse(
            row('URL-REWARD', label + '已完成，但尚未确认积分到账 | offerId=offer1') + '\n' + end(0, 100),
            [key]
        )
        for (const [fields, offer, complete] of [
            ['completed=true | pointsGained=10', 'offer1', true],
            ['completed=false | pointsGained=10', 'offer1', false],
            ['completed=true | pointsGained=0', 'offer1', false],
            ['completed=true | pointsGained=10', 'different', false]
        ]) {
            const second = parse(
                row('URL-REWARD', label + '领取成功 | offerId=' + offer + ' | ' + fields + ' | currentBalance=110') +
                    '\n' +
                    proof({ [key]: { status: 'complete' } }) +
                    '\n' +
                    end(10, 110),
                [key],
                2
            )
            const merged = mergeReports([first, second], [key])
            assert.equal(merged.complete, complete)
            assert.equal(merged.accounts[0].gained, 10)
        }
    }
})
