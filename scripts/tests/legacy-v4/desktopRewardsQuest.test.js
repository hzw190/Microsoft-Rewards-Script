import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { inspectQuestFlight } from '../../dist/rewards/shared/parsers/PunchCardStatus.js'
import { classifyDesktopRewardsQuest, isDesktopRewardsWeeklyQuest } from '../../dist/rewards/shared/parsers/DesktopRewardsQuestStatus.js'
import { PunchCards } from '../../dist/rewards/browser/actions/BrowserPunchCards.js'
import ReactModule from '../../dist/rewards/shared/parsers/RewardsPageParser.js'

const require=createRequire(import.meta.url)
const { emptyState, buildReminder, processReminder }=require('../autorun/desktop-quest-reminders.cjs')
const flight=readFileSync(new URL('./fixtures/desktop-weekly-flight.txt',import.meta.url),'utf8')
const id='WW_pcparent_RewardsApp_weekly_Exclusive_Octw3_2026_punchcard'
const now=new Date('2026-10-19T06:31:50Z')
const check=(text=flight,date=now)=>classifyDesktopRewardsQuest(inspectQuestFlight(text),id,date)
const proof=(date=now,text=flight)=>({checkedAt:date.toISOString(),quests:[check(text,date)]})

test('the captured eight-row quest distinguishes app-only web locks from the daily calendar',()=>{
    const result=check()
    assert.equal(result.status,'verified')
    assert.deepEqual(result.progress,{completed:2,total:8})
    assert.equal(result.expiresAt,'2026-10-25T08:00:00.000Z')
    assert.deepEqual(result.tasks.map(task=>task.status),['complete','pastUnconfirmed','complete','future','future','future','future','future'])
    assert.equal(result.tasks[1].scheduledDate,'2026-10-18')
    assert.equal(result.tasks[1].searchTerm,'室内香草花园')
    assert.equal(result.tasks[3].scheduledDate,'2026-10-20')
})

test('Tuesday exposes its own incomplete task even when the web says app-only locked',()=>{
    const tuesday=new Date('2026-10-20T02:00:00Z'),result=check(flight,tuesday)
    assert.equal(result.tasks[3].status,'due')
    assert.equal(result.tasks[3].evidence,'weekdaySchedule')
    assert.equal(result.tasks.filter(task=>task.status==='due').length,1)
    const notice=buildReminder(proof(tuesday),emptyState(),tuesday)
    assert.match(notice.body,/今日对应任务，需在应用确认解锁并完成/)
    assert.doesNotMatch(notice.body,/已解锁/)
})

test('explicit server unlock can expose a second task before its calendar day',()=>{
    const data=inspectQuestFlight(flight)
    data.rows[3].actions[0].isLocked=false
    const result=classifyDesktopRewardsQuest(data,id,now)
    assert.equal(result.tasks[3].status,'due')
    assert.equal(result.tasks[3].evidence,'serverUnlocked')
})

test('missing progress, expiry, rows, incorrect weekday or expired campaigns never produce a task reminder',()=>{
    for(const text of [flight.replace('2/8 个任务','3/8 个任务'),flight.replace('expiresAt','expiryMissing'),flight.replace('_Tuesday_','_Monday_'),flight.replace('2026-10-25T08:00:00.000Z','2026-10-26T08:00:00.000Z')]) {
        assert.equal(check(text).status,'unknown')
        assert.equal(buildReminder({checkedAt:now.toISOString(),quests:[check(text)]},emptyState(),now),null)
    }
    const expired=new Date('2026-10-25T08:00:00Z')
    assert.equal(check(flight,expired).status,'expired')
    assert.equal(buildReminder(proof(expired),emptyState(),expired),null)
})

test('completed and future tasks are excluded and overdue availability is stated accurately',()=>{
    const notice=buildReminder(proof(),emptyState(),now)
    assert.equal(notice.items.length,1)
    assert.match(notice.body,/室内香草.*往期未完成，需在应用确认能否补做/)
    assert.match(notice.body,/今日已完成：居家HIIT锻炼/)
    assert.doesNotMatch(notice.body,/笑出声来|西风带详解|初学者写作/)
    assert.match(notice.body,/桌面 Rewards 应用/)
})

function memoryStore(){let value=null;return {read:()=>value?structuredClone(value):null,write:next=>{value=structuredClone(next)}}}

test('accepted reminders are delivered once per task; next-day newly due task generates a new reminder',async()=>{
    const store=memoryStore(),sent=[],send=async notice=>{sent.push(notice);return true}
    assert.equal((await processReminder(proof(),store,send,now)).status,'accepted')
    assert.equal((await processReminder(proof(),store,send,now)).status,'quiet')
    const tuesday=new Date('2026-10-20T02:00:00Z')
    assert.equal((await processReminder(proof(tuesday),store,send,tuesday)).taskCount,1)
    assert.equal(sent.length,2)
    assert.match(sent[1].body,/笑出声来/)
    assert.doesNotMatch(sent[1].body,/室内香草/)
})

test('a second newly available task on the same day cannot generate a second daily notification',async()=>{
    const store=memoryStore();let sent=0
    const send=async()=>{sent++;return true}
    await processReminder(proof(),store,send,now)
    const changed=proof();changed.quests[0].tasks[3].status='due'
    assert.equal((await processReminder(changed,store,send,now)).status,'dailyLimit')
    assert.equal(sent,1)
    const tuesday=new Date('2026-10-20T02:00:00Z')
    assert.equal((await processReminder(proof(tuesday),store,send,tuesday)).status,'accepted')
    assert.equal(sent,2)
})

test('failed delivery is not marked sent; retry succeeds, and daily three-attempt cap is separate from reward jobs',async()=>{
    const store=memoryStore()
    assert.equal((await processReminder(proof(),store,async()=>false,now)).status,'sendFailed')
    assert.equal(Object.keys(store.read().delivered).length,0)
    assert.equal((await processReminder(proof(),store,async()=>true,now)).status,'accepted')
    const failed=memoryStore();let sends=0
    for(let i=0;i<4;i++)await processReminder(proof(),failed,async()=>{sends++;throw Error('secret URL must not be persisted')},now)
    assert.equal(sends,3)
    assert.doesNotMatch(JSON.stringify(failed.read()),/secret URL/)
})

test('stale snapshots and corrupt reminder ledgers cannot send messages',async()=>{
    let calls=0
    await assert.rejects(processReminder(proof(),memoryStore(),async()=>{calls++},new Date('2026-10-19T07:00:00Z')),/Stale/)
    await assert.rejects(processReminder(proof(),{read:()=>({version:0})},async()=>{calls++},now),/Invalid reminder ledger/)
    assert.equal(calls,0)
})

test('a malformed or null reminder ledger recovers from its backup instead of treating delivered tasks as new',()=>{
    const {readLedger}=require('../autorun/check-desktop-quests.cjs')
    const dir=mkdtempSync(join(tmpdir(),'rewards-reminder-ledger-')),file=join(dir,'ledger.json')
    try {
        writeFileSync(file,'null')
        assert.throws(()=>readLedger(file),/cannot be recovered/)
        const state=emptyState();state.delivered.alreadySent={acceptedAt:now.toISOString()}
        writeFileSync(file+'.bak',JSON.stringify(state))
        assert.deepEqual(readLedger(file),state)
    } finally {for(const path of [file,file+'.bak'])try{unlinkSync(path)}catch{};rmdirSync(dir)}
})

test('app-only quests are never auto-reported even when non-point quests are enabled',async()=>{
    assert.equal(isDesktopRewardsWeeklyQuest(id),true)
    assert.equal(isDesktopRewardsWeeklyQuest('WW_pcparent_Halloween_punchcard'),false)
    const html=text=>`<script>self.__next_f.push([1,${JSON.stringify(text)}])</script>`
    const earn=html(JSON.stringify(['/earn/quest/'+id,{title:'Rewards App weekly Exclusive Quest',children:['+','70']}]))
    let submissions=0
    const bot={config:{workers:{doPunchCards:true},skipNonPointTasks:false},logger:{info(){},warn(){},debug(){},error(){}},
        browser:{func:{getRewardsPageHtml:async url=>url.includes('/quest/')?html(flight):earn,reportServerAction:async()=>{submissions++}}},
        activities:{doClaimReward:async()=>{submissions++}},nextActions:{reportActivity:'must-not-run'},userData:{currentPoints:5525}}
    bot.browser.react=new ReactModule.default(bot)
    await new PunchCards(bot).runMobile({dashboard:{punchCards:[]}})
    assert.equal(submissions,0)
    assert.equal((await new PunchCards(bot).verify()).status,'deferred')
})
