param([switch]$Install, [switch]$CatchUp, [switch]$CheckOnly, [switch]$TestRun, [switch]$RemindersOnly, [switch]$RepairNotice, [switch]$Force)
$ErrorActionPreference = 'Stop'
$Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$MainAutomation = Join-Path $Root '.automation'
$Automation = if ($TestRun) { Join-Path $MainAutomation ('manual-tests\' + [DateTime]::Now.ToString('yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)) } else { $MainAutomation }
$MaxAttempts = if ($TestRun) { 1 } else { 3 }
$LogRoot = Join-Path $Automation 'logs'
$ReportRoot = Join-Path $Automation 'reports'
$StateRoot = Join-Path $Automation 'states'
$SecretPath = Join-Path $MainAutomation 'serverchan.key'
$Parser = Join-Path $PSScriptRoot 'report.cjs'
$Utf8 = [Text.UTF8Encoding]::new($true, $true)
$ChinaZone = [TimeZoneInfo]::FindSystemTimeZoneById('China Standard Time')

function Get-ChinaNow { return [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $ChinaZone) }
function Get-RepairStamp { return (Get-ChinaNow).ToString('yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8) }
function Read-Json([string]$Path) { return ([IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8) | ConvertFrom-Json) }
function Resolve-NodePath {
    $configPath = Join-Path $MainAutomation 'runner.json'
    if (Test-Path -LiteralPath $configPath) {
        $config = Read-Json $configPath
        if ($config.PSObject.Properties['nodePath'] -and -not [string]::IsNullOrWhiteSpace([string]$config.nodePath)) {
            $configured = [string]$config.nodePath
            if (Test-Path -LiteralPath $configured -PathType Leaf) { return (Resolve-Path -LiteralPath $configured).Path }
            throw "找不到 Node.js 可执行文件（runner.json 配置）：$configured"
        }
    }
    $command = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $command) { $command = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 }
    if ($command -and $command.Path) { return $command.Path }
    throw '找不到 Node.js：请把 node 加入 PATH，或在 .automation/runner.json 中设置 nodePath。'
}
function Write-JsonAtomic([string]$Path, $Value) {
    $temporary = $Path + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
    try {
        [IO.File]::WriteAllText($temporary, ($Value | ConvertTo-Json -Depth 20), $Utf8)
        if ([IO.File]::Exists($Path)) { [IO.File]::Replace($temporary, $Path, ($Path + '.bak'), $true) }
        else { [IO.File]::Move($temporary, $Path) }
    } finally { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force } }
}
function Save-State($State) {
    Write-JsonAtomic (Join-Path $StateRoot ($State.date + '.json')) $State
    if ($State.date -eq (Get-ChinaNow).ToString('yyyy-MM-dd')) { Write-JsonAtomic (Join-Path $Automation 'state.json') $State }
}
function Append-Utf8Log([string]$Path, [string]$Text) {
    [IO.File]::AppendAllText($Path, $Text + [Environment]::NewLine, $Utf8)
}
function Write-RunnerLog([string]$Message) {
    $path = Join-Path $LogRoot ((Get-ChinaNow).ToString('yyyy-MM-dd') + '.runner.log')
    Append-Utf8Log $path ((Get-ChinaNow).ToString('s') + ' ' + $Message)
}
function Backup-RepairFile([string]$Path, [string]$BackupRoot) {
    if (-not [IO.File]::Exists($Path)) { return }
    [IO.File]::Copy($Path, (Join-Path $BackupRoot ([IO.Path]::GetFileName($Path))), $true)
}
function Reset-PushForRepair($State) {
    $State.noticeSent = $false
    $State.noticeSentAt = $null
    $State.notificationAttempts = 0
    $State.notificationError = $null
}
function Reset-ForcedRun($State, [string]$BackupRoot, [string]$Day) {
    foreach ($path in @(
        (Join-Path $StateRoot ($Day + '.json')),
        (Join-Path $Automation 'state.json'),
        (Join-Path $ReportRoot ($Day + '.notice.json'))
    )) { Backup-RepairFile $path $BackupRoot }
    foreach ($path in @(
        (Get-ChildItem -LiteralPath $LogRoot -Filter "$Day-attempt-*.log" -File -ErrorAction SilentlyContinue),
        (Get-ChildItem -LiteralPath $ReportRoot -Filter "$Day-attempt-*.json" -File -ErrorAction SilentlyContinue)
    )) {
        if ($null -eq $path) { continue }
        foreach ($item in @($path)) { Backup-RepairFile $item.FullName $BackupRoot }
    }
    $workers = @($State.requiredWorkers)
    if (-not $workers.Count) { $workers = @(Get-EnabledWorkers) }
    $State.attempts = 0
    $State.requiredWorkers = @($workers)
    $State.nextWorkers = @($workers)
    $State.complete = $false
    $State.finished = $false
    $State.active = $null
    $State.noticePath = $null
    $State.startedAt = $null
    $State.endedAt = $null
    $State.lastAttemptEndedAt = $null
    if ($State.PSObject.Properties['idleDurationMs']) { $State.idleDurationMs = 0 }
    else { $State | Add-Member -NotePropertyName idleDurationMs -NotePropertyValue 0 }
    Reset-PushForRepair $State
}
function Get-EnabledWorkers {
    $config = Read-Json (Join-Path $Root 'config.json')
    return @($config.workers.PSObject.Properties | Where-Object { $_.Value -eq $true } | ForEach-Object Name)
}
function Invoke-Report([string]$LogPath, [int]$Attempt, [int]$ExitCode, [string[]]$Workers, [string]$Day) {
    $output = Join-Path $ReportRoot ("$Day-attempt-$Attempt.json")
    $workersArg = if ($Workers.Count) { $Workers -join ',' } else { '-' }
    & $Node $Parser attempt --log $LogPath --attempt $Attempt --exit $ExitCode --workers $workersArg --out $output
    if ($LASTEXITCODE -ne 0) { throw '生成任务复核报告失败，未把解析错误当成任务完成' }
    return $output
}
function Refresh-Summary($State) {
    $output = Join-Path $ReportRoot ($State.date + '.notice.json')
    $workersArg = if (@($State.requiredWorkers).Count) { @($State.requiredWorkers) -join ',' } else { '-' }
    $startedArg = if ($State.startedAt) { [string]$State.startedAt } else { '-' }
    $endedArg = if ($State.endedAt) { [string]$State.endedAt } else { '-' }
    $idleArg = if ($State.PSObject.Properties['idleDurationMs']) { [string]$State.idleDurationMs } else { '0' }
    & $Node $Parser summary --dir $ReportRoot --day $State.date --attempts $State.attempts --workers $workersArg --started $startedArg --ended $endedArg --idle-ms $idleArg --out $output
    if ($LASTEXITCODE -ne 0) { throw '汇总运行结果失败' }
    $notice = Read-Json $output
    $State.complete = [bool]$notice.complete
    $State.nextWorkers = @($notice.retryWorkers)
    $State.noticePath = $output
    Save-State $State
    return $notice
}

function Collect-Output([string]$LogPath) {
    foreach ($suffix in @('.stdout.tmp', '.stderr.tmp')) {
        $source = $LogPath + $suffix
        if (Test-Path -LiteralPath $source) {
            $text = [IO.File]::ReadAllText($source, $Utf8)
            if ($text) { Append-Utf8Log $LogPath $text }
            Remove-Item -LiteralPath $source -Force
        }
    }
}
function Invoke-DesktopQuestReminders {
    $checker = Join-Path $PSScriptRoot 'check-desktop-quests.cjs'
    if (-not (Test-Path -LiteralPath $checker)) { return }
    $proofPath = Join-Path $ReportRoot ((Get-ChinaNow).ToString('yyyy-MM-dd') + '-desktop-quests.json')
    $stdout = $proofPath + '.stdout.tmp'
    $stderr = $proofPath + '.stderr.tmp'
    try {
        $probe = Start-Process -FilePath $Node -ArgumentList ('"{0}" --out "{1}" --notify --daily' -f $checker,$proofPath) -WorkingDirectory $Root -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
        $null = $probe.Handle
        if (-not $probe.WaitForExit(60000)) {
            & (Join-Path $env:WINDIR 'System32\taskkill.exe') /PID $probe.Id /T /F | Out-Null
            throw 'ReminderTimeout'
        }
        $probe.WaitForExit(); $probe.Refresh()
        if ($probe.ExitCode -ne 0) { throw 'ReminderFailed' }
        $proof = Read-Json $proofPath
        if ($proof.notification.status -eq 'accepted') { Write-RunnerLog ('桌面应用任务提醒推送接口已接受消息；待办数=' + $proof.notification.taskCount) }
    } catch { Write-RunnerLog '桌面应用任务检查或提醒未成功，将在下次每日运行时检查。' }
    finally { foreach ($temporary in @($stdout,$stderr)) { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force } } }
}
function Stop-OwnedTree($Active) {
    if (-not $Active.pid) { return }
    $process = Get-Process -Id ([int]$Active.pid) -ErrorAction SilentlyContinue
    if ($process -and $process.ProcessName -eq 'node' -and $process.StartTime.ToUniversalTime().Ticks.ToString() -eq $Active.startTicks) {
        & (Join-Path $env:WINDIR 'System32\taskkill.exe') /PID $process.Id /T /F | Out-Null
        $process.WaitForExit(10000) | Out-Null
    }
}
function Send-PendingNotice($State) {
    if (-not $State.finished -or $State.noticeSent -or -not $State.noticePath -or [int]$State.notificationAttempts -ge 3) { return }
    $State.notificationAttempts = [int]$State.notificationAttempts + 1
    Save-State $State
    try {
        if (-not (Test-Path -LiteralPath $SecretPath)) { throw 'MissingKey' }
        $key = [IO.File]::ReadAllText($SecretPath).Trim()
        if ($key -notmatch '^SCT[A-Za-z0-9]+$') { throw 'InvalidKey' }
        $notice = Read-Json $State.noticePath
        $form = 'title=' + [Uri]::EscapeDataString($notice.title) + '&desp=' + [Uri]::EscapeDataString($notice.body)
        $response = Invoke-RestMethod -Method Post -Uri ('https://sctapi.ftqq.com/' + $key + '.send') -Body ([Text.Encoding]::UTF8.GetBytes($form)) -ContentType 'application/x-www-form-urlencoded; charset=utf-8' -TimeoutSec 20
        if ($null -eq $response -or $null -eq $response.code -or [int]$response.code -ne 0) { throw 'ProviderRejected' }
        $State.noticeSent = $true
        $State.noticeSentAt = (Get-ChinaNow).ToString('s')
        $State.notificationError = $null
        Write-RunnerLog ("$($State.date) 推送接口已接受消息")
    } catch {
        # Never persist an exception URL: it contains the SendKey.
        $State.notificationError = '推送请求未确认成功；会在后续补跑检查时重试，最多 3 次。'
        Write-RunnerLog ("$($State.date) $($State.notificationError)")
    } finally {
        $key = $null
        Save-State $State
    }
}

if ($CheckOnly) {
    $Node = Resolve-NodePath
    foreach ($path in @($Node, $Parser, (Join-Path $Root 'dist\index.js'), (Join-Path $Root 'config.json'))) {
        if (-not (Test-Path -LiteralPath $path)) { throw "找不到运行依赖：$path" }
    }
    Write-Output '启动器依赖和 PowerShell 5.1 语法检查通过；未启动奖励程序或发送通知。'
    exit 0
}

if ($Install) {
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $launcher = Join-Path $PSScriptRoot 'Launch-Hidden.vbs'
    $executor = Join-Path $env:WINDIR 'System32\wscript.exe'
    $action = New-ScheduledTaskAction -Execute $executor -Argument ('//B //Nologo "{0}"' -f $launcher) -WorkingDirectory $Root
    $daily = New-ScheduledTaskTrigger -Daily -At '22:00'
    $daily.StartBoundary = (Get-ChinaNow).Date.AddHours(22).ToString("yyyy-MM-dd'T'HH:mm:ss") + '+08:00'
    $daily.RandomDelay = 'PT30M'
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 6)
    $settings.DisallowStartIfOnBatteries = $false
    $settings.StopIfGoingOnBatteries = $false
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName 'MicrosoftRewardsDaily' -Action $action -Trigger $daily -Settings $settings -Principal $principal -Description '北京时间每天 22:00–22:30 随机开始一次；补做剩余任务，仅失败重试，最多 3 次，推送官网今日累计积分及脚本新增。' -Force | Out-Null
    $catchupAction = New-ScheduledTaskAction -Execute $executor -Argument ('//B //Nologo "{0}" -CatchUp' -f $launcher) -WorkingDirectory $Root
    $logon = New-ScheduledTaskTrigger -AtLogOn -User $user
    $logon.Delay = 'PT2M'
    $check = New-ScheduledTaskTrigger -Daily -At '23:05'
    $check.StartBoundary = (Get-ChinaNow).Date.AddHours(23).AddMinutes(5).ToString("yyyy-MM-dd'T'HH:mm:ss") + '+08:00'
    $check.Repetition = New-CimInstance -ClassName MSFT_TaskRepetitionPattern -Namespace Root/Microsoft/Windows/TaskScheduler -ClientOnly -Property @{ Interval = 'PT10M'; Duration = 'PT25M'; StopAtDurationEnd = $false }
    $catchupSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 6)
    $catchupSettings.DisallowStartIfOnBatteries = $false
    $catchupSettings.StopIfGoingOnBatteries = $false
    Register-ScheduledTask -TaskName 'MicrosoftRewardsCatchUp' -Action $catchupAction -Trigger @($logon, $check) -Settings $catchupSettings -Principal $principal -Description '仅晚间补救：23:05、23:15、23:25 检查漏跑、失败和推送失败；登录补跑限 22:00 后，成功后不检测新任务，每天最多 3 次。' -Force | Out-Null
    Write-Output '定时运行与补跑检查任务已更新。'
    exit 0
}

$repairSwitches = @($RepairNotice, $Force, $CatchUp, $TestRun, $Install)
if (@($repairSwitches | Where-Object { $_ }).Count -gt 1) {
    throw '这些参数不能同时使用：-RepairNotice、-Force、-CatchUp、-TestRun、-Install'
}
if ($RemindersOnly -and ($RepairNotice -or $Force)) {
    throw '这些参数不能同时使用：-RemindersOnly 与 -RepairNotice/-Force'
}

$day = (Get-ChinaNow).ToString('yyyy-MM-dd')
if (-not $TestRun -and -not $RemindersOnly -and -not $RepairNotice -and (Get-ChinaNow).TimeOfDay -lt [TimeSpan]::FromMinutes(22 * 60)) { exit 0 }
$Node = Resolve-NodePath
New-Item -ItemType Directory -Path $MainAutomation, $Automation, $LogRoot, $ReportRoot, $StateRoot -Force | Out-Null
try { $lock = [IO.File]::Open((Join-Path $MainAutomation 'runner.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None) }
catch [IO.IOException] { exit 0 }
try {
    if ($RemindersOnly) { Invoke-DesktopQuestReminders; exit 0 }
    $dailyWorkExecuted = $false
    $path = Join-Path $StateRoot ($day + '.json')
    $state = $null
    try {
        if (Test-Path -LiteralPath $path) { $state = Read-Json $path }
        elseif (Test-Path -LiteralPath (Join-Path $Automation 'state.json')) {
            $legacy = Read-Json (Join-Path $Automation 'state.json')
            if ($legacy.date -eq $day) { $state = $legacy }
        }
    } catch {
        Write-RunnerLog '状态文件损坏，尝试读取原子写入备份并保留今日日志计数。'
        foreach ($backup in @($path + '.bak', (Join-Path $Automation 'state.json.bak'))) {
            try { if (Test-Path -LiteralPath $backup) { $candidate=Read-Json $backup; if ($candidate.date -eq $day) { $state=$candidate; break } } } catch { }
        }
    }
    $existingAttempts = @(Get-ChildItem -LiteralPath $LogRoot -Filter "$day-attempt-*.log" | ForEach-Object { if ($_.Name -match '-attempt-(\d+)\.log$') { [int]$Matches[1] } })
    $highestAttempt = if ($existingAttempts.Count) { ($existingAttempts | Measure-Object -Maximum).Maximum } else { 0 }
    if (-not $state -or $state.version -ne 2) {
        $oldAttempts = if ($state) { [int]$state.attempts } else { 0 }
        $oldComplete = if ($state) { [bool]$state.complete } else { $false }
        $hadLegacyState = $null -ne $state
        $state = [pscustomobject]@{ version=2; date=$day; attempts=[Math]::Max($oldAttempts,$highestAttempt); requiredWorkers=@(Get-EnabledWorkers); nextWorkers=@(Get-EnabledWorkers); complete=$oldComplete; finished=($oldComplete -or $oldAttempts -ge 3); active=$null; noticePath=$null; noticeSent=($hadLegacyState -and ($oldComplete -or $oldAttempts -ge 3)); noticeSentAt=$null; notificationAttempts=0; notificationError=$null; startedAt=$null; endedAt=$null; lastAttemptEndedAt=$null }
        if (Get-ChildItem -LiteralPath $ReportRoot -Filter "$day-attempt-*.json") { Refresh-Summary $state | Out-Null; $state.finished=$state.complete -or $state.attempts -ge 3 }
        Save-State $state
    }
    foreach ($field in @('startedAt','endedAt','lastAttemptEndedAt')) {
        if (-not $state.PSObject.Properties[$field]) { $state | Add-Member -NotePropertyName $field -NotePropertyValue $null }
    }
    $state.attempts = [Math]::Max([int]$state.attempts, $highestAttempt)
    if ($Force) {
        $backupRoot = Join-Path $MainAutomation ('repairs\' + $day + '\' + (Get-RepairStamp) + '-force')
        New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
        Reset-ForcedRun $state $backupRoot $day
        Save-State $state
        Write-RunnerLog ("$day 人工强制补跑已归档历史记录")
    }
    if ($state.active) {
        Stop-OwnedTree $state.active
        Collect-Output $state.active.logPath
        $state.lastAttemptEndedAt = if ($state.active.endedAt) { $state.active.endedAt } else { [DateTime]::UtcNow.ToString('o') }
        Append-Utf8Log $state.active.logPath '上一次运行器意外中断；本次不会与遗留进程并发运行。'
        Invoke-Report $state.active.logPath ([int]$state.active.attempt) -2 @($state.active.workers) $day | Out-Null
        $state.active = $null
        Refresh-Summary $state | Out-Null
    }
    if ($RepairNotice) {
        if (-not $state.finished -or -not $state.noticePath) { throw '仅能在当日运行已结束后重建通知' }
        $backupRoot = Join-Path $MainAutomation ('repairs\' + $day + '\' + (Get-RepairStamp) + '-notice')
        New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
        Backup-RepairFile $state.noticePath $backupRoot
        $notice = Refresh-Summary $state
        Reset-PushForRepair $state
        Save-State $state
        Write-RunnerLog ("$day 人工重建报告并重置推送状态；完成=" + [bool]$notice.complete)
    }
    if (-not $RepairNotice -and -not $state.finished -and -not $state.complete -and [int]$state.attempts -lt $MaxAttempts) {
        while ([int]$state.attempts -lt $MaxAttempts -and -not $state.complete -and (Get-ChinaNow).ToString('yyyy-MM-dd') -eq $day -and (Get-ChinaNow).TimeOfDay -lt [TimeSpan]::FromSeconds(86380)) {
            $dailyWorkExecuted = $true
            $workers = @($state.nextWorkers)
            if (-not $workers.Count) { $workers = @($state.requiredWorkers) }
            $attempt = [int]$state.attempts + 1
            $logPath = Join-Path $LogRoot ("$day-attempt-$attempt.log")
            $state.attempts = $attempt
            if ($state.PSObject.Properties['resumeFromEndedAt'] -and $state.resumeFromEndedAt) {
                $gap = ([DateTime]::UtcNow - [DateTimeOffset]::Parse($state.resumeFromEndedAt).UtcDateTime).TotalMilliseconds
                if (-not $state.PSObject.Properties['idleDurationMs']) { $state | Add-Member -NotePropertyName idleDurationMs -NotePropertyValue 0 }
                $state.idleDurationMs = [double]$state.idleDurationMs + [Math]::Max(0,$gap)
                $state.resumeFromEndedAt = $null
            }
            if ($attempt -eq 1 -and -not $state.startedAt) { $state.startedAt = [DateTime]::UtcNow.ToString('o') }
            $state.active = [pscustomobject]@{ attempt=$attempt; logPath=$logPath; workers=$workers; pid=$null; startTicks=$null; endedAt=$null }
            Save-State $state
            [IO.File]::WriteAllText($logPath, ('[' + (Get-ChinaNow).ToString('s') + "] 第 $attempt/3 次运行；选择任务=" + ($workers -join ',') + [Environment]::NewLine), $Utf8)
            $saved = @{}
            $exitCode = -1
            try {
                foreach ($name in @('REWARDS_AUTORUN','REWARDS_AUTORUN_WORKERS','REWARDS_AUTORUN_ATTEMPT','TZ','NO_COLOR','NO_PROXY','no_proxy')) { $saved[$name]=[Environment]::GetEnvironmentVariable($name,'Process') }
                [Environment]::SetEnvironmentVariable('REWARDS_AUTORUN','1','Process')
                [Environment]::SetEnvironmentVariable('REWARDS_AUTORUN_WORKERS',(ConvertTo-Json -InputObject $workers -Compress),'Process')
                [Environment]::SetEnvironmentVariable('REWARDS_AUTORUN_ATTEMPT',[string]$attempt,'Process')
                [Environment]::SetEnvironmentVariable('TZ','Asia/Shanghai','Process')
                [Environment]::SetEnvironmentVariable('NO_COLOR','1','Process')
                # The browser bypasses the local proxy for Microsoft domains (IE ProxyOverride),
                # but Node inherits HTTP(S)_PROXY and then every Rewards/App request fails with
                # "fetch failed". Align Node with the browser: go direct for Microsoft domains.
                $microsoftBypass = '*.bing.com,*.microsoft.com,*.microsoftonline.com,*.live.com,*.rewardsplatform.microsoft.com'
                $noProxy = [Environment]::GetEnvironmentVariable('NO_PROXY','Process')
                $noProxy = if ([string]::IsNullOrWhiteSpace($noProxy)) { "localhost,127.0.0.1,::1,$microsoftBypass" } else { "$noProxy,$microsoftBypass" }
                [Environment]::SetEnvironmentVariable('NO_PROXY',$noProxy,'Process')
                [Environment]::SetEnvironmentVariable('no_proxy',$noProxy,'Process')
                $process = Start-Process -FilePath $Node -ArgumentList '.\dist\index.js' -WorkingDirectory $Root -WindowStyle Hidden -PassThru -RedirectStandardOutput ($logPath + '.stdout.tmp') -RedirectStandardError ($logPath + '.stderr.tmp')
                $null = $process.Handle
                $state.active.pid = $process.Id
                $state.active.startTicks = $process.StartTime.ToUniversalTime().Ticks.ToString()
                Save-State $state
                # Stop before the Beijing date changes; do not execute tomorrow's offers in today's ledger.
                $remainingMs = ((Get-ChinaNow).Date.AddDays(1).AddSeconds(-10) - (Get-ChinaNow)).TotalMilliseconds
                $waitMs = [int][Math]::Max(0,[Math]::Min(90 * 60 * 1000,$remainingMs))
                if (-not $process.WaitForExit($waitMs)) { Stop-OwnedTree $state.active; $exitCode = -3 }
                else { $process.WaitForExit(); $process.Refresh(); $exitCode = $process.ExitCode }
            } catch { Write-RunnerLog '启动或运行异常；该次尝试计入每日上限。' }
            finally {
                foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name,$saved[$name],'Process') }
                Collect-Output $logPath
                Append-Utf8Log $logPath "进程退出码=$exitCode"
                $state.lastAttemptEndedAt = [DateTime]::UtcNow.ToString('o')
                $state.active.endedAt = $state.lastAttemptEndedAt
                Save-State $state
            }
            Invoke-Report $logPath $attempt $exitCode $workers $day | Out-Null
            $state.active = $null
            Refresh-Summary $state | Out-Null
            if (-not $state.complete -and [int]$state.attempts -lt $MaxAttempts) { Start-Sleep -Seconds 60 }
        }
        $state.finished = $true
        Save-State $state
    }
    if (-not $RepairNotice) {
        if ([int]$state.attempts -ge 3) { $state.finished=$true; Save-State $state }
        if ($state.complete) { $state.finished=$true }
    }
    if ($state.finished -and -not $state.endedAt -and $state.lastAttemptEndedAt) {
        $state.endedAt = $state.lastAttemptEndedAt
        Save-State $state
    }
    # Recover a crash after saving the final timestamp but before replacing the notice.
    if ($state.finished -and -not $state.noticeSent -and $state.noticePath) {
        Refresh-Summary $state | Out-Null
    }
    Send-PendingNotice $state
    # Check app tasks only with the daily run (including a missed daily run
    # recovered by catch-up). An idle hourly check never opens this page.
    if (-not $TestRun -and (-not $CatchUp -or $dailyWorkExecuted)) { Invoke-DesktopQuestReminders }
    # Deliver previously failed notifications without executing old days' reward jobs.
    foreach ($file in Get-ChildItem -LiteralPath $StateRoot -Filter '*.json') {
        if ($file.BaseName -ne $day) {
            try {
                $previous=Read-Json $file.FullName
                if ($previous.finished -and -not $previous.noticeSent -and $previous.noticePath -and $previous.startedAt) {
                    if (-not $previous.endedAt -and $previous.lastAttemptEndedAt) {
                        if (-not $previous.PSObject.Properties['endedAt']) { $previous | Add-Member -NotePropertyName endedAt -NotePropertyValue $null }
                        $previous.endedAt=$previous.lastAttemptEndedAt
                    }
                    Refresh-Summary $previous | Out-Null
                }
                Send-PendingNotice $previous
            } catch { Write-RunnerLog '旧日期推送状态无法读取。' }
        }
    }
    $runnerResult = if ($state.finished -and -not $state.complete) { 2 } elseif ($state.finished -and $state.noticePath -and -not $state.noticeSent) { 3 } else { 0 }
} finally { $lock.Dispose() }
exit $runnerResult
