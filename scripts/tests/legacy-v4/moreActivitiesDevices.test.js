import assert from 'node:assert/strict'
import test,{before,after} from 'node:test'
import {readFileSync} from 'node:fs'
import {chromium} from 'patchright'
import {combineMoreActivitiesChecks} from '../../dist/rewards/shared/parsers/MoreActivitiesStatus.js'
import BrowserFuncModule from '../../dist/browser/BrowserFunc.js'
import {MicrosoftRewardsBot} from '../../dist/index.js'
import {verifyAutorunTasks} from '../../dist/rewards/AutorunVerification.js'

const BrowserFunc=BrowserFuncModule.default
const pending=readFileSync(new URL('./fixtures/moreactivities-desktop-20261020.html',import.meta.url),'utf8')
const completed=readFileSync(new URL('./fixtures/moreactivities-complete.html',import.meta.url),'utf8')
let browser
before(async()=>{browser=await chromium.launch({headless:true})})
after(async()=>{await browser?.close()})

test('mobile completion or absence cannot hide a desktop pending task or a failed desktop read',()=>{
    const check=status=>({status,reason:status})
    for(const mobile of ['complete','notApplicable']){
        assert.equal(combineMoreActivitiesChecks(check(mobile),check('pending')).status,'pending')
        assert.equal(combineMoreActivitiesChecks(check(mobile),check('unknown')).status,'unknown')
    }
    assert.equal(combineMoreActivitiesChecks(check('complete'),check('complete')).status,'complete')
    assert.equal(combineMoreActivitiesChecks(check('notApplicable'),check('notApplicable')).status,'notApplicable')
})

test('fresh per-device pages retain desktop 35/40 pending even when the mobile page is complete',async()=>{
    const contexts=[]
    async function pageFor(body){
        const context=await browser.newContext();contexts.push(context)
        await context.route('**/*',route=>route.request().resourceType()==='document'?route.fulfill({contentType:'text/html; charset=utf-8',body}):route.abort())
        return context.newPage()
    }
    try{
        const bot={isMobile:true,mainMobilePage:await pageFor(completed),mainDesktopPage:await pageFor(pending),logger:{info(){}}}
        const func=new BrowserFunc(bot),result=await func.getMoreActivitiesStatusForDevices()
        assert.equal(result.status,'pending');assert.match(result.reason,/桌面端：网页进度=35\/40/)
        await bot.mainDesktopPage.close()
        assert.equal((await func.getMoreActivitiesStatusForDevices()).status,'unknown')
        assert.equal(contexts[0].pages().length,1)
    }finally{for(const context of contexts)await context.close()}
})

for(const mode of ['serial-no-search','interleaved-no-search','full-api-no-search','parallel-search'])test(`daily main flow executes both device sweeps and keeps sessions until final verification: ${mode}`,async()=>{
    const saved={...process.env},bot=new MicrosoftRewardsBot(),calls=[],closed=[]
    process.env.REWARDS_AUTORUN='1';process.env.REWARDS_AUTORUN_ATTEMPT=mode.startsWith('interleaved')?'1':'2'
    const workers=Object.fromEntries(Object.keys(bot.config.workers).map(key=>[key,key==='doMorePromotions']))
    bot.config={...bot.config,workers,ensureStreakProtection:false,
        experimental:{...bot.config.experimental,apiSearch:mode==='full-api-no-search',apiSearchOnBing:true,edgeBrowsing:false},
        searchSettings:{...bot.config.searchSettings,parallelSearching:mode==='parallel-search'}}
    bot.logger={info(){},warn(){},error(){},debug(){}}
    bot.http={setDefaultHeaders(){}}
    const account={email:'fixture@example.test',geoLocale:'CN',langCode:'zh-CN',proxy:{url:''}}
    const dashboard={dashboard:{userStatus:{availablePoints:100},userProfile:{attributes:{country:'CN'}},morePromotions:[]}}
    bot.browserFactory={createBrowser:async()=>{
        const isMobile=bot.isMobile;let isClosed=false
        const context={newPage:async()=>({isClosed:()=>isClosed,context:()=>context}),cookies:async()=>[],close:async()=>{isClosed=true;closed.push(isMobile)}}
        return{context,fingerprint:{headers:{}}}
    }}
    bot.login={login:async()=>{}}
    bot.browser.func={getDashboardData:async()=>dashboard,isPartialDashboard:()=>false,
        getBrowserEarnablePoints:async()=>({mobileSearchPoints:0,desktopSearchPoints:0}),
        checkpointActiveSession:async()=>true,closeBrowser:async context=>context.close(),getCurrentPoints:async()=>100,
        getMoreActivitiesStatusForDevices:async()=>{
            assert.equal(bot.mainMobilePage.isClosed(),false);assert.equal(bot.mainDesktopPage.isClosed(),false)
            return{status:'complete',reason:'both devices verified'}
        }}
    bot.activities={doMorePromotions:async()=>{
        const page=bot.isMobile?bot.mainMobilePage:bot.mainDesktopPage
        assert.ok(page&&!page.isClosed());calls.push(bot.isMobile)
    }}
    bot.searchManager={getSearchPoints:async()=>({doMobile:mode==='parallel-search',doDesktop:mode==='parallel-search'}),searchMobile:async()=>0,searchDesktop:async()=>0}
    try{
        assert.equal((await bot.Main(account)).collectedPoints,0)
        assert.equal(calls.filter(Boolean).length,2);assert.equal(calls.filter(value=>!value).length,2)
        assert.deepEqual(calls.slice(-2),[true,false]);assert.equal(closed.length,2)
    }finally{
        for(const key of ['REWARDS_AUTORUN','REWARDS_AUTORUN_ATTEMPT'])if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key]
    }
})

test('final autorun status uses the combined device result even when a mobile-only reader says complete',async()=>{
    const saved=process.env.REWARDS_AUTORUN;process.env.REWARDS_AUTORUN='1';let proof
    const bot={config:{workers:{doMorePromotions:true}},browser:{func:{isPartialDashboard:()=>true,getDashboardData:async()=>({dashboard:{morePromotions:[]}}),
        getMoreActivitiesStatus:async()=>({status:'complete',reason:'mobile 35/35'}),
        getMoreActivitiesStatusForDevices:async()=>({status:'pending',reason:'desktop 35/40'})}},logger:{info(_p,_tag,message){proof=JSON.parse(message)}}}
    try{await verifyAutorunTasks(bot);assert.equal(proof.workers.doMorePromotions.status,'pending')}
    finally{if(saved===undefined)delete process.env.REWARDS_AUTORUN;else process.env.REWARDS_AUTORUN=saved}
})
