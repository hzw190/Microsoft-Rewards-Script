$ErrorActionPreference = 'Stop'
$Source = $PSScriptRoot
$Sandbox = Join-Path ([IO.Path]::GetTempPath()) ('RewardsAutorunAudit-' + [Guid]::NewGuid().ToString('N'))
$nodeCommand = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $nodeCommand) { $nodeCommand = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 }
if (-not $nodeCommand) { throw 'Node.js executable not found on PATH.' }
$Node = $nodeCommand.Path
$WindowsPowerShell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$Utf8Bom = [Text.UTF8Encoding]::new($true)
$Day = [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow,[TimeZoneInfo]::FindSystemTimeZoneById('China Standard Time')).ToString('yyyy-MM-dd')
function Assert($Condition,[string]$Message) { if (-not $Condition) { throw $Message } }
function Fixture([string]$Name,[string]$Mode) {
    $dir=Join-Path $Sandbox $Name
    New-Item -ItemType Directory -Path (Join-Path $dir 'scripts\autorun'),(Join-Path $dir 'dist'),(Join-Path $dir '.automation\reports'),(Join-Path $dir '.automation\logs') -Force | Out-Null
    $runnerPath=Join-Path $Source 'Run-Daily.new.ps1'
    if (-not (Test-Path -LiteralPath $runnerPath)) { $runnerPath=Join-Path $Source 'Run-Daily.ps1' }
    $runner=[IO.File]::ReadAllText($runnerPath,[Text.Encoding]::UTF8).Replace('Start-Sleep -Seconds 60','Start-Sleep -Seconds 0')
    $runner=$runner.Replace('return [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $ChinaZone)', 'return [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $ChinaZone).Date.AddHours(22).AddMinutes(45)')
    [IO.File]::WriteAllText((Join-Path $dir 'scripts\autorun\Run-Daily.ps1'),$runner,$Utf8Bom)
    Copy-Item -LiteralPath (Join-Path $Source 'report.cjs') -Destination (Join-Path $dir 'scripts\autorun\report.cjs')
    [IO.File]::WriteAllText((Join-Path $dir 'config.json'),'{"headless":false,"workers":{"doDailySet":true,"doReadToEarn":true}}',[Text.Encoding]::UTF8)
    $fake=@'
const fs=require('fs');
const root='.automation/';
const workers=JSON.parse(process.env.REWARDS_AUTORUN_WORKERS);
const n=fs.existsSync(root+'fake-count')?Number(fs.readFileSync(root+'fake-count','utf8'))+1:1;
fs.writeFileSync(root+'fake-count',String(n));
fs.writeFileSync(root+'selected-'+n+'.json',JSON.stringify(workers));
fs.writeFileSync(root+'attempt-'+n+'.txt',process.env.REWARDS_AUTORUN_ATTEMPT||'missing');
if(process.env.REWARDS_AUTORUN!=='1') throw Error('Autorun mode was not passed');
const mode='__MODE__';
const states=Object.fromEntries(workers.map(k=>[k,{status:k==='doReadToEarn'&&mode==='pending'?'pending':'complete',reason:'中文服务端复核'}]));
const log=(tag,m,s)=>console.log(`[2026/10/13 04:00:${s}] [fixture] [INFO] MAIN [${tag}] ${m}`);
log('AUTORUN-VERIFY',JSON.stringify({workers:states}),'50');
log('ACCOUNT-END',`账户完成 | 获得积分=${mode==='resume'?5:0} | 原余额=${mode==='resume'?100:4478} | 现余额=${mode==='resume'?105:4478}`,'57');
log('RUN-END','全部账户完成','58');
'@
    [IO.File]::WriteAllText((Join-Path $dir 'dist\index.js'),$fake.Replace('__MODE__',$Mode),[Text.Encoding]::UTF8)
    return $dir
}
function Run-Fixture([string]$Root,[switch]$CatchUp) {
    [string[]]$extra = @()
    if ($CatchUp) { $extra = @('-CatchUp') }
    & $WindowsPowerShell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $Root 'scripts\autorun\Run-Daily.ps1') @extra
    Assert ($LASTEXITCODE -in @(0,2,3)) 'Fixture runner exited with a fatal error'
    return ([IO.File]::ReadAllText((Join-Path $Root '.automation\state.json'),[Text.Encoding]::UTF8)|ConvertFrom-Json)
}

$dir=Fixture 'utf8' 'complete'
$hash=(Get-FileHash (Join-Path $dir 'config.json')).Hash
$state=Run-Fixture $dir
Assert ($state.attempts -eq 1 -and $state.complete) 'UTF-8 success was incorrectly retried'
Assert ((Get-FileHash (Join-Path $dir 'config.json')).Hash -eq $hash) 'Desktop config changed'
$notice=Get-Content (Join-Path $dir ('.automation\reports\'+$Day+'.notice.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
Assert ($notice.body -match '4,478 分' -and $notice.body -match '已确认完成：2 类') 'Notification metrics or Chinese status damaged'
$actualLog=Join-Path $dir ('.automation\logs\'+$Day+'-attempt-1.log')
$actualBytes=[IO.File]::ReadAllBytes($actualLog)
$actualText=[Text.UTF8Encoding]::new($false,$true).GetString($actualBytes)
Assert ($actualBytes[0] -eq 239 -and $actualBytes[1] -eq 187 -and $actualBytes[2] -eq 191) 'Log is missing its UTF-8 BOM'
Assert ($actualText -match '全部账户完成' -and $actualText -match '中文服务端复核' -and $actualText -notmatch ([char]65533)) 'UTF-8 log contains damaged or substituted Chinese'
Assert (-not $state.noticeSent -and $state.notificationAttempts -eq 1) 'Missing key was silently treated as sent'
Assert ($state.startedAt -and $state.endedAt -and $state.endedAt -eq $state.lastAttemptEndedAt) 'Single-round duration was not finalized'
Assert ($notice.body -match '总任务时长：' -and $notice.body -notmatch '历史记录缺少起止时间') 'Final notice did not contain the finalized duration'
Assert ((Get-Content (Join-Path $dir '.automation\attempt-1.txt') -Raw) -eq '1') 'First run was not marked as first attempt'
Write-Output 'PASS: Windows PowerShell 5.1 UTF-8 capture, correct metrics, config preservation and pending notification'

$dir=Fixture 'max-three' 'pending'
$state=Run-Fixture $dir
Assert ($state.attempts -eq 3 -and $state.finished -and -not $state.complete) 'Three-attempt cap failed'
Assert ((Get-Content (Join-Path $dir '.automation\fake-count') -Raw) -eq '3') 'Wrong number of program invocations'
$selected=Get-Content (Join-Path $dir '.automation\selected-2.json') -Raw | ConvertFrom-Json
Assert (@($selected).Count -eq 1 -and $selected[0] -eq 'doReadToEarn') 'Completed daily task was selected for retry'
Assert ((Get-Content (Join-Path $dir '.automation\attempt-2.txt') -Raw) -eq '2' -and (Get-Content (Join-Path $dir '.automation\attempt-3.txt') -Raw) -eq '3') 'Retry was incorrectly marked as first attempt'
$endedAt=$state.endedAt
$startedAt=$state.startedAt
$noticeFile=Join-Path $dir ('.automation\reports\'+$Day+'.notice.json')
[IO.File]::WriteAllText($noticeFile,'{"body":"stale notice saved before final timestamp","title":"old","complete":false,"retryWorkers":["doReadToEarn"]}',[Text.Encoding]::UTF8)
Run-Fixture $dir | Out-Null
Assert ((Get-Content (Join-Path $dir '.automation\fake-count') -Raw) -eq '3') 'Finished state caused an extra reward run'
$repeat=Get-Content (Join-Path $dir '.automation\state.json') -Raw -Encoding UTF8 | ConvertFrom-Json
Assert ($repeat.endedAt -eq $endedAt -and $repeat.startedAt -eq $startedAt) 'Notification retry changed the task duration'
$notice=Get-Content $noticeFile -Raw -Encoding UTF8 | ConvertFrom-Json
Assert ($notice.body -match '总任务时长：' -and $notice.body -notmatch 'stale notice') 'Notice was not rebuilt after final-state crash recovery'
Write-Output 'PASS: Retry only unfinished category, maximum three actual invocations, repeated checks do not run rewards'

$dir=Fixture 'resume' 'resume'
$report=@{version=2;attempt=1;workers=@('doDailySet','doReadToEarn');exitCode=0;finished=$true;accounts=@(@{id='fixture';gained=10;initial=90;balance=100;ended=$true;fatal=$false;workers=@{doDailySet=@{status='complete';reason='完成'};doReadToEarn=@{status='pending';reason='未完成'}}})}
$report | ConvertTo-Json -Depth 10 | Set-Content (Join-Path $dir ('.automation\reports\'+$Day+'-attempt-1.json')) -Encoding UTF8
$originalStart=[DateTime]::UtcNow.AddHours(-1).ToString('o')
[pscustomobject]@{version=2;date=$Day;attempts=1;requiredWorkers=@('doDailySet','doReadToEarn');nextWorkers=@('doReadToEarn');complete=$false;finished=$false;active=$null;noticePath=$null;noticeSent=$false;noticeSentAt=$null;notificationAttempts=0;notificationError=$null;startedAt=$originalStart} | ConvertTo-Json -Depth 10 | Set-Content (Join-Path $dir '.automation\state.json') -Encoding UTF8
$state=Run-Fixture $dir
Assert ($state.attempts -eq 2 -and $state.complete) 'Resume discarded attempts or progress'
$selected=Get-Content (Join-Path $dir '.automation\selected-1.json') -Raw | ConvertFrom-Json
Assert (@($selected).Count -eq 1 -and $selected[0] -eq 'doReadToEarn') 'Resume did not retain selective retry plan'
$notice=Get-Content (Join-Path $dir ('.automation\reports\'+$Day+'.notice.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
Assert ($notice.body -match '\+15 分' -and $notice.body -match '105 分' -and $notice.body -match '已确认完成：2 类') 'Cross-run total or previously completed category was lost'
Assert ($state.startedAt -eq $originalStart -and $notice.body -match '总任务时长：\*\* 1 小时') 'Resume reset the initial start instead of including all rounds and gaps'
Assert ((Get-Content (Join-Path $dir '.automation\attempt-1.txt') -Raw) -eq '2') 'Resumed second attempt incorrectly enabled first-run scheduling'
Write-Output 'PASS: Restart recovery retains selected workers, attempts, total gains and earlier completed categories'

$dir=Fixture 'corrupt-state' 'complete'
[IO.File]::WriteAllText((Join-Path $dir '.automation\state.json'),'{broken')
[IO.File]::WriteAllText((Join-Path $dir ('.automation\logs\'+$Day+'-attempt-1.log')),'interrupted')
$state=Run-Fixture $dir
Assert ($state.attempts -eq 2) 'Corrupt state reset existing attempt ledger'
$notice=Get-Content (Join-Path $dir ('.automation\reports\'+$Day+'.notice.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
Assert ($notice.body -match '历史记录缺少起止时间') 'Missing historical start was replaced with a false single-round duration'
Write-Output 'PASS: Corrupt state recovery does not reset the daily attempt count'

$dir=Fixture 'atomic-backup' 'complete'
Run-Fixture $dir | Out-Null
[IO.File]::WriteAllText((Join-Path $dir ('.automation\states\'+$Day+'.json')),'{broken')
$state=Run-Fixture $dir
Assert ($state.complete -and $state.attempts -eq 1) 'Valid atomic backup was not recovered'
Assert ((Get-Content (Join-Path $dir '.automation\fake-count') -Raw) -eq '1') 'State corruption reran an already completed job'
Run-Fixture $dir | Out-Null
$state=Run-Fixture $dir
Assert ($state.notificationAttempts -eq 3 -and -not $state.noticeSent) 'Notification retry cap or acceptance tracking failed'
Write-Output 'PASS: Atomic backup prevents extra runs; notification failures retry separately at most three times'

$dir=Fixture 'orphan-recovery' 'complete'
$orphanScript=Join-Path $dir 'orphan.js'
[IO.File]::WriteAllText($orphanScript,'setTimeout(()=>{},60000);',[Text.Encoding]::UTF8)
$orphan=Start-Process -FilePath $Node -ArgumentList ('"'+$orphanScript+'"') -WindowStyle Hidden -PassThru
$logPath=Join-Path $dir ('.automation\logs\'+$Day+'-attempt-1.log')
[IO.File]::WriteAllText($logPath,'interrupted attempt')
$active=@{attempt=1;logPath=$logPath;workers=@('doReadToEarn');pid=$orphan.Id;startTicks=$orphan.StartTime.ToUniversalTime().Ticks.ToString()}
[pscustomobject]@{version=2;date=$Day;attempts=1;requiredWorkers=@('doDailySet','doReadToEarn');nextWorkers=@('doReadToEarn');complete=$false;finished=$false;active=$active;noticePath=$null;noticeSent=$false;noticeSentAt=$null;notificationAttempts=0;notificationError=$null} | ConvertTo-Json -Depth 10 | Set-Content (Join-Path $dir '.automation\state.json') -Encoding UTF8
$state=Run-Fixture $dir
Assert ($state.attempts -eq 2 -and $state.complete -and -not $state.active) 'Interrupted active job did not recover'
Assert (-not (Get-Process -Id $orphan.Id -ErrorAction SilentlyContinue)) 'Owned orphan process was not stopped before retry'
Write-Output 'PASS: Orphan process is stopped by recorded PID and creation time before a new run starts'

$dir=Fixture 'duration-with-waits' 'pending'
$runnerFile=Join-Path $dir 'scripts\autorun\Run-Daily.ps1'
[IO.File]::WriteAllText($runnerFile,([IO.File]::ReadAllText($runnerFile).Replace('Start-Sleep -Seconds 0','Start-Sleep -Seconds 1')),$Utf8Bom)
$state=Run-Fixture $dir
$elapsed=([DateTimeOffset]::Parse($state.endedAt)-[DateTimeOffset]::Parse($state.startedAt)).TotalSeconds
Assert ($elapsed -ge 2) 'Wall-clock duration excluded inter-attempt waiting'
Assert ($state.endedAt -eq $state.lastAttemptEndedAt) 'Duration ended after notification processing'
Write-Output 'PASS: Total duration includes round gaps, persists on resume and remains frozen during notification retries'

$dir=Fixture 'previous-day-notice' 'complete'
$priorDay=([DateTime]::ParseExact($Day,'yyyy-MM-dd',$null)).AddDays(-1).ToString('yyyy-MM-dd')
New-Item -ItemType Directory -Path (Join-Path $dir '.automation\states') -Force | Out-Null
$priorNotice=Join-Path $dir ('.automation\reports\'+$priorDay+'.notice.json')
[IO.File]::WriteAllText($priorNotice,'{"body":"stale previous-day notice","title":"old"}',[Text.Encoding]::UTF8)
Copy-Item -LiteralPath (Join-Path $Sandbox ('utf8\.automation\reports\'+$Day+'-attempt-1.json')) -Destination (Join-Path $dir ('.automation\reports\'+$priorDay+'-attempt-1.json'))
$priorStart=[DateTime]::UtcNow.AddDays(-1).ToString('o')
$priorEnd=[DateTime]::UtcNow.AddDays(-1).AddHours(1).ToString('o')
[pscustomobject]@{version=2;date=$priorDay;attempts=1;requiredWorkers=@('doDailySet','doReadToEarn');nextWorkers=@();complete=$true;finished=$true;active=$null;noticePath=$priorNotice;noticeSent=$false;noticeSentAt=$null;notificationAttempts=0;notificationError=$null;startedAt=$priorStart;lastAttemptEndedAt=$priorEnd} | ConvertTo-Json -Depth 10 | Set-Content (Join-Path $dir ('.automation\states\'+$priorDay+'.json')) -Encoding UTF8
Run-Fixture $dir | Out-Null
$priorState=Get-Content (Join-Path $dir ('.automation\states\'+$priorDay+'.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
$notice=Get-Content $priorNotice -Raw -Encoding UTF8 | ConvertFrom-Json
Assert ($notice.body -match '总任务时长：\*\* 1 小时' -and $priorState.endedAt -eq $priorEnd) 'Previous-day notice used retry time or stale content as task duration'
Assert ($priorState.notificationAttempts -eq 1 -and (Get-Content (Join-Path $dir '.automation\fake-count') -Raw) -eq '1') 'Prior-day notification recovery ran extra reward jobs'
Write-Output 'PASS: Previous-day notification recovery rebuilds the report using original task timestamps without rerunning rewards'

$dir=Fixture 'manual-test-mode' 'pending'
[IO.File]::WriteAllText((Join-Path $dir '.automation\state.json'),('{"date":"'+$Day+'","attempts":3,"complete":false}'),[Text.Encoding]::UTF8)
$originalLedger=Get-Content (Join-Path $dir '.automation\state.json') -Raw
& $WindowsPowerShell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $dir 'scripts\autorun\Run-Daily.ps1') -TestRun
Assert ($LASTEXITCODE -eq 2) 'Single manual test pending status was lost'
$testDir=Get-ChildItem -LiteralPath (Join-Path $dir '.automation\manual-tests') -Directory | Select-Object -First 1
$testState=Get-Content (Join-Path $testDir.FullName 'state.json') -Raw -Encoding UTF8 | ConvertFrom-Json
Assert ($testState.attempts -eq 1 -and $testState.finished -and -not $testState.complete) 'Manual test exceeded one real invocation'
Assert ((Get-Content (Join-Path $dir '.automation\state.json') -Raw) -eq $originalLedger) 'Manual test overwrote the formal daily ledger'
Assert ((Get-Content (Join-Path $dir '.automation\attempt-1.txt') -Raw) -eq '1') 'Manual test failed to use first-attempt interleaving'
$rootLock=[IO.File]::Open((Join-Path $dir '.automation\runner.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
try {
    & $WindowsPowerShell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $dir 'scripts\autorun\Run-Daily.ps1') -TestRun
    Assert ($LASTEXITCODE -eq 0) 'Manual test did not respect the shared lock'
    Assert ((Get-Content (Join-Path $dir '.automation\fake-count') -Raw) -eq '1') 'Manual test started concurrently with an existing runner'
} finally { $rootLock.Dispose() }
Write-Output 'PASS: Manual live-test mode runs one first attempt, preserves the daily ledger and shares the production lock'
$dir=Fixture 'finished-day-no-extra-probe' 'complete'
[IO.File]::WriteAllText((Join-Path $dir 'config.json'),'{"workers":{"doDailySet":true,"doReadToEarn":true,"doMorePromotions":true}}',[Text.Encoding]::UTF8)
$state=Run-Fixture $dir
$forbiddenProbe="require('fs').writeFileSync('.automation/unexpected-probe','1');process.exit(1);"
[IO.File]::WriteAllText((Join-Path $dir 'scripts\autorun\check-more-promotions.cjs'),$forbiddenProbe,[Text.Encoding]::UTF8)
[IO.File]::WriteAllText((Join-Path $dir 'scripts\autorun\check-desktop-quests.cjs'),$forbiddenProbe,[Text.Encoding]::UTF8)
$state=Run-Fixture $dir -CatchUp
Assert ($state.attempts -eq 1 -and $state.complete) 'Hourly catch-up reopened a successful daily job'
Assert (-not (Test-Path -LiteralPath (Join-Path $dir '.automation\unexpected-probe'))) 'Hourly catch-up inspected new tasks after daily success'
Write-Output 'PASS: A successful daily run is never reopened or inspected for new tasks by idle hourly catch-up'
$dir=Fixture 'desktop-reminders' 'complete'
$state=Run-Fixture $dir
$state.attempts=3; $state.noticeSent=$true
foreach ($stateFile in @((Join-Path $dir '.automation\state.json'),(Join-Path $dir ('.automation\states\'+$Day+'.json')))) {
    $state | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $stateFile -Encoding UTF8
}
$checker=@'
const fs=require('fs');
if(!process.argv.includes('--notify')||!process.argv.includes('--daily'))throw Error('Missing daily notification mode');
const output=process.argv[process.argv.indexOf('--out')+1];
fs.appendFileSync('.automation/reminder-check-count','1');
fs.writeFileSync(output,JSON.stringify({checkedAt:new Date().toISOString(),quests:[],notification:{status:'quiet',notified:false}}));
'@
[IO.File]::WriteAllText((Join-Path $dir 'scripts\autorun\check-desktop-quests.cjs'),$checker,[Text.Encoding]::UTF8)
$state=Run-Fixture $dir -CatchUp
Assert ($state.attempts -eq 3 -and (Get-Content (Join-Path $dir '.automation\fake-count') -Raw) -eq '1') 'Manual reminders restarted the reward job'
Assert (-not (Test-Path -LiteralPath (Join-Path $dir '.automation\reminder-check-count'))) 'Hourly catch-up started the desktop reminder check'
$state=Run-Fixture $dir
Assert ((Get-Content (Join-Path $dir '.automation\reminder-check-count') -Raw) -eq '1') 'Daily invocation did not select the daily desktop reminder mode'
$stateHash=(Get-FileHash (Join-Path $dir '.automation\state.json')).Hash
& $WindowsPowerShell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $dir 'scripts\autorun\Run-Daily.ps1') -RemindersOnly
Assert ($LASTEXITCODE -eq 0 -and (Get-Content (Join-Path $dir '.automation\reminder-check-count') -Raw) -eq '11') 'Reminders-only entry did not check the app quest'
Assert ((Get-FileHash (Join-Path $dir '.automation\state.json')).Hash -eq $stateHash) 'Reminders-only entry changed the daily reward ledger'
$rootLock=[IO.File]::Open((Join-Path $dir '.automation\runner.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
try {
    & $WindowsPowerShell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $dir 'scripts\autorun\Run-Daily.ps1') -RemindersOnly
    Assert ((Get-Content (Join-Path $dir '.automation\reminder-check-count') -Raw) -eq '11') 'Manual reminders ignored the shared runner lock'
} finally { $rootLock.Dispose() }
Write-Output 'PASS: App reminders use daily mode, skip idle hourly checks, preserve the ledger, and share the existing runner lock'
$dir=Fixture 'missed-daily-reminder' 'complete'
[IO.File]::WriteAllText((Join-Path $dir 'scripts\autorun\check-desktop-quests.cjs'),$checker,[Text.Encoding]::UTF8)
$state=Run-Fixture $dir -CatchUp
Assert ($state.complete -and (Get-Content (Join-Path $dir '.automation\reminder-check-count') -Raw) -eq '1') 'Recovering a missed daily run omitted its daily app reminder'
$state=Run-Fixture $dir -CatchUp
Assert ((Get-Content (Join-Path $dir '.automation\reminder-check-count') -Raw) -eq '1') 'Later idle catch-up repeated the daily app check'
Write-Output 'PASS: Catch-up can recover a missed daily job and its reminder once, without converting reminders to hourly checks'
Write-Output ('Audit fixtures (no credentials, no live Rewards, no outgoing notifications): ' + $Sandbox)

$dir=Fixture 'daytime-catchup-gate' 'complete'
$runnerPath=Join-Path $dir 'scripts\autorun\Run-Daily.ps1'
$runner=[IO.File]::ReadAllText($runnerPath,[Text.Encoding]::UTF8).Replace('.Date.AddHours(22).AddMinutes(45)', '.Date.AddHours(14)')
[IO.File]::WriteAllText($runnerPath,$runner,$Utf8Bom)
& $WindowsPowerShell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $runnerPath -CatchUp
Assert ($LASTEXITCODE -eq 0 -and -not (Test-Path -LiteralPath (Join-Path $dir '.automation\fake-count'))) 'Daytime logon ran the evening reward job'
Write-Output 'PASS: Daytime catch-up cannot run the evening job before 22:00 Beijing time'
$dir=Fixture 'evening-migration' 'resume'
$resumeEnd=[DateTime]::UtcNow.AddHours(-8).ToString('o')
$resumeStart=[DateTime]::UtcNow.AddHours(-9).ToString('o')
$report=@{version=2;attempt=1;workers=@('doDailySet','doReadToEarn');exitCode=0;finished=$true;accounts=@(@{id='fixture';gained=10;initial=90;balance=100;ended=$true;fatal=$false;workers=@{doDailySet=@{status='complete'};doReadToEarn=@{status='complete'}}})}
$report | ConvertTo-Json -Depth 10 | Set-Content (Join-Path $dir ('.automation\reports\'+$Day+'-attempt-1.json')) -Encoding UTF8
[pscustomobject]@{version=2;date=$Day;attempts=1;requiredWorkers=@('doDailySet','doReadToEarn');nextWorkers=@('doDailySet','doReadToEarn');complete=$false;finished=$false;active=$null;noticePath=$null;noticeSent=$false;noticeSentAt=$null;notificationAttempts=0;notificationError=$null;startedAt=$resumeStart;endedAt=$null;lastAttemptEndedAt=$resumeEnd;resumeFromEndedAt=$resumeEnd} | ConvertTo-Json -Depth 10 | Set-Content (Join-Path $dir '.automation\state.json') -Encoding UTF8
$state=Run-Fixture $dir
Assert ($state.attempts -eq 2 -and $state.complete -and $state.startedAt -eq $resumeStart) 'Schedule migration reset the daily history'
Assert ($state.idleDurationMs -ge 8*60*60*1000 -and -not $state.resumeFromEndedAt) 'Schedule migration counted the daytime idle gap as task time'
$notice=Get-Content (Join-Path $dir ('.automation\reports\'+$Day+'.notice.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
Assert ($notice.body -match '\+15 分') 'Schedule migration lost or duplicated earlier gains'
Write-Output 'PASS: Evening migration preserves earlier attempts and gains and excludes the daytime idle gap'

function Run-ExtraFixture([string]$FixtureRoot, [string[]]$Arguments) {
    & $WindowsPowerShell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $FixtureRoot 'scripts\autorun\Run-Daily.ps1') @Arguments
    $exitCode = $LASTEXITCODE
    Assert ($exitCode -in @(0,2,3)) "Repair entry exited with a fatal error: $exitCode"
    return ([IO.File]::ReadAllText((Join-Path $FixtureRoot '.automation\state.json'),[Text.Encoding]::UTF8)|ConvertFrom-Json)
}

$dir=Fixture 'repair-notice' 'complete'
$state=Run-Fixture $dir
$noticeFile=Join-Path $dir ('.automation\reports\'+$Day+'.notice.json')
[void][IO.File]::Open((Join-Path $dir '.automation\serverchan.key'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None).Dispose()
[IO.File]::WriteAllText((Join-Path $dir '.automation\serverchan.key'),'SCTtesttoken123',[Text.Encoding]::UTF8)
$statePath=Join-Path $dir '.automation\state.json'
$sentState=Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
$sentState.noticeSent=$true
$sentState.noticeSentAt=[DateTime]::Now.ToString('s')
$sentState.notificationAttempts=1
$sentState.notificationError=$null
$sentState | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $statePath -Encoding UTF8
$state=$sentState
Assert ($state.noticeSent -and $state.notificationAttempts -eq 1) 'Repair fixture did not have a completed notification to resend'
[IO.File]::WriteAllText($noticeFile,'{"body":"obsolete repair notice","title":"old","complete":true,"retryWorkers":[]}',[Text.Encoding]::UTF8)
$repairRoot=Join-Path $dir '.automation\repairs'
[IO.File]::WriteAllText((Join-Path $dir 'repair-link-sentinel'),'',[Text.Encoding]::UTF8)
$repairRunner=Join-Path $dir 'scripts\autorun\Run-Daily.repair.ps1'
$repairSource=[IO.File]::ReadAllText((Join-Path $dir 'scripts\autorun\Run-Daily.ps1'),[Text.Encoding]::UTF8)
$repairSource=$repairSource.Replace('    Send-PendingNotice $state','    if (-not (Test-Path -LiteralPath (Join-Path $Root ''repair-link-sentinel''))) { Send-PendingNotice $state }')
[IO.File]::WriteAllText($repairRunner,$repairSource,$Utf8Bom)
& $WindowsPowerShell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $repairRunner -RepairNotice
Assert ($LASTEXITCODE -in @(0,2,3)) 'Notice repair exited with a fatal error'
$state=Get-Content $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
Assert ((-not $state.noticeSent) -and $state.notificationAttempts -eq 0 -and (-not $state.notificationError)) 'Notice repair did not re-arm the existing push path'
Assert ((Get-Content (Join-Path $dir '.automation\fake-count') -Raw) -eq '1') 'Notice repair launched a reward run'
$notice=Get-Content $noticeFile -Raw -Encoding UTF8 | ConvertFrom-Json
Assert ($notice.body -notmatch 'obsolete repair notice' -and $notice.body -match '总任务时长：') 'Notice repair failed to rebuild the report from existing attempts'
$backup=Get-ChildItem -LiteralPath $repairRoot -Recurse -File -Filter (($Day+'.notice.json')) | Select-Object -First 1
Assert ($backup -and ((Get-Content $backup.FullName -Raw) -match 'obsolete repair notice')) 'Notice repair did not back up the previous notice'
Write-Output 'PASS: Notice repair rebuilds the report, backs up the old copy, re-arms push, and never runs rewards'

$dir=Fixture 'force-rerun' 'complete'
Run-Fixture $dir | Out-Null
$oldLog=Join-Path $dir ('.automation\logs\'+$Day+'-attempt-1.log')
$oldReport=Join-Path $dir ('.automation\reports\'+$Day+'-attempt-1.json')
Assert ((Test-Path -LiteralPath $oldLog) -and (Test-Path -LiteralPath $oldReport)) 'Force fixture is missing the original attempt artifacts'
$originalLogHash=(Get-FileHash -LiteralPath $oldLog).Hash
$state=Run-ExtraFixture $dir @('-Force')
Assert ($state.attempts -eq 1 -and $state.complete -and (Get-Content (Join-Path $dir '.automation\fake-count') -Raw) -eq '2') 'Force rerun did not start one fresh three-round ledger'
Assert ((Get-FileHash -LiteralPath $oldLog).Hash -eq $originalLogHash) 'Force rerun overwrote an archived attempt log'
$backupRoot=Join-Path $dir '.automation\repairs'
$archived=Get-ChildItem -LiteralPath $backupRoot -Recurse -File | Where-Object { $_.Name -like '*-force' -or $_.DirectoryName -like '*-force' }
Assert (@($archived).Count -ge 3) 'Force rerun did not back up state, logs and reports'
Write-Output 'PASS: Force rerun archives the original ledger and artifacts, then starts a fresh attempt sequence'

$dir=Fixture 'repair-mutual-exclusion' 'complete'
Run-Fixture $dir | Out-Null
& $WindowsPowerShell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $dir 'scripts\autorun\Run-Daily.ps1') -RepairNotice -Force
Assert ($LASTEXITCODE -ne 0) 'Mutually exclusive repair switches were accepted'
Assert ((Get-Content (Join-Path $dir '.automation\fake-count') -Raw) -eq '1') 'Rejected repair switches still launched rewards'
Write-Output 'PASS: Repair switches reject conflicting combinations before running rewards'
