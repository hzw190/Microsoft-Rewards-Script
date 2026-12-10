param([switch]$Apply)
$ErrorActionPreference = 'Stop'
$Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$LogRoot = Join-Path $Root '.automation\logs'
$Marker = '〔不可恢复字符〕'
$Gbk = [Text.Encoding]::GetEncoding(936, [Text.EncoderFallback]::ExceptionFallback, [Text.DecoderFallback]::ExceptionFallback)
$Decoder = [Text.Encoding]::GetEncoding(65001, [Text.EncoderFallback]::ExceptionFallback, [Text.DecoderReplacementFallback]::new($Marker))
$Utf8 = [Text.UTF8Encoding]::new($true, $true)
$Envelope = '\[\d{4}/\d{1,2}/\d{1,2} [\d:]+\] \[[^\]\r\n]+\] \[(?:INFO|WARN|ERROR|DEBUG)\] (?:MAIN|MOBILE|DESKTOP) \[[^\]\r\n]+\] '

function Get-Entries([string]$Content) {
    $matches = [regex]::Matches($Content, $Envelope)
    for ($i=0; $i -lt $matches.Count; $i++) {
        $prefix = $matches[$i]
        $end = if ($i+1 -lt $matches.Count) { $matches[$i+1].Index } else { $Content.Length }
        $body = $Content.Substring($prefix.Index+$prefix.Length, $end-$prefix.Index-$prefix.Length)
        $wrapper = [regex]::Match($body, '\[\d{4}-\d{2}-\d{2}T[\d:]+\]')
        $tail = ''
        if ($wrapper.Success) { $tail=$body.Substring($wrapper.Index); $body=$body.Substring(0,$wrapper.Index) }
        $identity = [regex]::Match($prefix.Value, '(MAIN|MOBILE|DESKTOP) \[([^\]]+)\]').Value
        [pscustomobject]@{prefix=$prefix.Value; start=$prefix.Index; identity=$identity; body=$body.TrimEnd([char[]]"`r`n"); tail=$tail}
    }
}

$reference = @(Get-Entries ([IO.File]::ReadAllText((Join-Path $LogRoot '2026-10-13-attempt-1.log'),$Utf8)))
$backupDir = Join-Path $Root ('.automation\backups\log-encoding-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$reports = @()
foreach ($name in @('2026-10-13-attempt-2.log','2026-10-13-attempt-3.log')) {
    $path=Join-Path $LogRoot $name
    $content=[IO.File]::ReadAllText($path,$Utf8)
    if ($content -notmatch '鍏ㄩ儴|绉垎|寮€濮|璐︽埛' -or $content.StartsWith('[日志修复]')) {
        Write-Output "$name 无需重复修复。"
        continue
    }
    $entries=@(Get-Entries $content)
    if (-not $entries.Count) { throw "找不到日志记录边界：$name" }
    $builder=[Text.StringBuilder]::new()
    [void]$builder.Append($content.Substring(0,$entries[0].start))
    $referenceRestored=0
    foreach ($entry in $entries) {
        $body=$Decoder.GetString($Gbk.GetBytes($entry.body))
        if ($body.Contains($Marker)) {
            # Only use a previous valid message if every surviving character (including numbers)
            # agrees and there is one unique candidate. Dynamic values are never substituted.
            $pattern='^'+[regex]::Escape($body).Replace([regex]::Escape($Marker+'?'),'(.{0,6}?)').Replace([regex]::Escape($Marker),'(.{0,6}?)')+'$'
            $candidates=@($reference | Where-Object { $_.identity -eq $entry.identity -and [regex]::IsMatch($_.body,$pattern) } | ForEach-Object body | Select-Object -Unique)
            if ($candidates.Count -eq 1) { $body=$candidates[0]; $referenceRestored++ }
        }
        # The following labels are exact constants in src/index.ts, corroborated by attempt-1.
        $body=$body.Replace('处理账户'+$Marker+'?','处理账户数=').Replace('原余'+$Marker+'?','原余额=').Replace('现余'+$Marker+'?','现余额=').Replace('运行分钟'+$Marker+'?','运行分钟数=').Replace('持续秒'+$Marker+'?','持续秒数=')
        # Exact session metadata labels are verified by src/browser/Browser.ts.
        if ($entry.identity -match '\[SESSION\]$') {
            $body=$body.Replace('正在恢复已保存的浏览器会'+$Marker+'?','正在恢复已保存的浏览器会话 ').Replace('Cookie'+$Marker+'?','Cookie数=').Replace('来源'+$Marker+'?','来源数=')
        }
        [void]$builder.Append($entry.prefix).Append($body).Append([Environment]::NewLine)
        if ($entry.tail) { [void]$builder.Append($entry.tail) }
    }
    $restored=$builder.ToString()
    $lost=[regex]::Matches($restored,[regex]::Escape($Marker)).Count
    $knownGarbled=[regex]::Matches($restored,'鍏ㄩ儴|绉垎|寮€濮|璐︽埛').Count
    if ($knownGarbled) { throw "逆向解码后仍有已知乱码，拒绝覆盖：$name" }
    $report=[pscustomobject]@{file=$name;records=$entries.Count;exactReferenceRestorations=$referenceRestored;unrecoverableFragments=$lost;originalSHA256=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash;applied=[bool]$Apply}
    $reports += $report
    if ($Apply) {
        New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
        $temporary=$path+'.repair.tmp'
        $note="[日志修复] 已逆转历史 GBK 误解码；只恢复有明确依据的静态文字。不可恢复片段用 $Marker 标出；原始字节已备份。"+[Environment]::NewLine
        [IO.File]::WriteAllText($temporary,$note+$restored,$Utf8)
        $backup=Join-Path $backupDir $name
        [IO.File]::Replace($temporary,$path,$backup,$true)
        if ((Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash -ne $report.originalSHA256) { throw '原始日志备份哈希不一致' }
    }
}
if ($Apply -and $reports.Count) { [IO.File]::WriteAllText((Join-Path $backupDir 'repair-report.json'),($reports|ConvertTo-Json -Depth 4),$Utf8) }
$reports | Format-Table -AutoSize file,records,exactReferenceRestorations,unrecoverableFragments,applied
if ($Apply) { Write-Output ('原始日志备份：'+$backupDir) }
