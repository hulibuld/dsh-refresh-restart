# dsh-refresh-restart - Windows restart helper (strictly ASCII for PowerShell 5.1).
#
# Started by explorer.exe (outside Chromium's kill-on-close job object).
# Two-phase handshake: write bootPath, wait for commitPath (abort on cancelPath or timeout),
# close/wait app, relaunch via explorer, and clean up all temp files in finally.

param(
    [Parameter(Mandatory = $true)][string]$PayloadFile
)

$ErrorActionPreference = 'Stop'

$payload = Get-Content -LiteralPath $PayloadFile -Raw | ConvertFrom-Json
$exe = [string]$payload.exe
$logPath = [string]$payload.logPath
$statePath = [string]$payload.statePath
$bootPath = [string]$payload.bootPath
$commitPath = [string]$payload.commitPath
$cancelPath = [string]$payload.cancelPath
$lnkPath = [string]$payload.lnkPath
$shortcutScriptPath = [string]$payload.shortcutScriptPath
$quitTimeoutMs = [int]$payload.quitTimeoutMs
if ($quitTimeoutMs -le 0) { $quitTimeoutMs = 20000 }
$openDelayMs = [int]$payload.openDelayMs
if ($openDelayMs -lt 0) { $openDelayMs = 800 }
$forceKill = [bool]$payload.forceKill

if ([string]::IsNullOrEmpty($exe)) {
    throw 'payload has no exe path'
}

$utf8 = New-Object System.Text.UTF8Encoding($false)
$appLnk = ''

function Write-Log {
    param([string]$Message)
    try {
        $line = (Get-Date).ToString('HH:mm:ss') + ' ' + $Message
        [IO.File]::AppendAllText($logPath, $line + "`r`n", $utf8)
    }
    catch { }
}

function Write-State {
    param([string]$Phase, [string]$Detail)
    try {
        $doc = [ordered]@{
            phase  = $Phase
            detail = $Detail
            at     = [int64]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
        }
        [IO.File]::WriteAllText($statePath, ($doc | ConvertTo-Json -Compress), $utf8)
    }
    catch { }
}

function Get-AppProcesses {
    param([int]$ExcludePid = 0)
    $found = New-Object System.Collections.ArrayList
    foreach ($proc in (Get-Process -ErrorAction SilentlyContinue)) {
        if ($null -eq $proc) { continue }
        if ($ExcludePid -gt 0 -and $proc.Id -eq $ExcludePid) { continue }
        $path = ''
        try { $path = [string]$proc.Path } catch { $path = '' }
        if ($path -ne '' -and $path -ieq $exe) { [void]$found.Add($proc) }
    }
    return , $found
}

function Wait-Commit {
    if ([string]::IsNullOrEmpty($commitPath)) { return $true }
    $limit = (Get-Date).AddMilliseconds(6000)
    while ((Get-Date) -lt $limit) {
        if (-not [string]::IsNullOrEmpty($cancelPath) -and (Test-Path -LiteralPath $cancelPath)) {
            Write-Log 'cancel marker seen before commit, aborting'
            return $false
        }
        if (Test-Path -LiteralPath $commitPath) { return $true }
        Start-Sleep -Milliseconds 100
    }
    Write-Log 'commit timeout, aborting safely without closing app'
    return $false
}

function Start-ViaShell {
    $shell = New-Object -ComObject WScript.Shell
    $lnk = [IO.Path]::Combine([IO.Path]::GetTempPath(), ('dsh-refresh-restart-app-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.lnk'))
    $shortcut = $shell.CreateShortcut($lnk)
    $shortcut.TargetPath = $exe
    $shortcut.WorkingDirectory = [IO.Path]::GetDirectoryName($exe)
    $shortcut.WindowStyle = 1
    $shortcut.Save()
    Start-Process -FilePath 'explorer.exe' -ArgumentList ('"' + $lnk + '"') | Out-Null
    return $lnk
}

function Wait-NewApp {
    param([int]$TimeoutMs, [datetime]$Since)
    $limit = (Get-Date).AddMilliseconds($TimeoutMs)
    while ((Get-Date) -lt $limit) {
        foreach ($proc in (Get-AppProcesses)) {
            $start = $null
            try { $start = $proc.StartTime } catch { $start = $null }
            if ($null -ne $start -and $start -gt $Since) { return $proc }
        }
        Start-Sleep -Milliseconds 300
    }
    return $null
}

try {
    try { [IO.File]::WriteAllText($bootPath, ('{"pid":' + $PID + '}'), $utf8) } catch { }

    Write-Log ('helper start pid=' + $PID + ' exe=' + $exe)
    Write-State 'starting' ''

    if (-not (Wait-Commit)) {
        Write-State 'cancelled' 'handshake cancelled'
        exit 0
    }

    Start-Sleep -Milliseconds 800

    $targets = Get-AppProcesses
    $ids = @($targets | ForEach-Object { $_.Id })
    Write-Log ('app processes: ' + ($ids -join ','))

    if (-not $forceKill) {
        foreach ($proc in $targets) {
            try { $null = $proc.CloseMainWindow() }
            catch { Write-Log ('CloseMainWindow failed for ' + $proc.Id + ': ' + $_.Exception.Message) }
        }

        Write-State 'quitting' ''
        $deadline = (Get-Date).AddMilliseconds($quitTimeoutMs)
        while ((Get-Date) -lt $deadline) {
            if ((Get-AppProcesses).Count -eq 0) { break }
            Start-Sleep -Milliseconds 300
        }
    }

    if ((Get-AppProcesses).Count -gt 0) {
        if (-not $forceKill) {
            Write-Log 'app did not exit, restart cancelled (forceKill is off)'
            Write-State 'cancelled' 'app did not exit'
            exit 0
        }
        Write-Log 'app did not exit, killing it (forceKill is on)'
        Write-State 'force-kill' ''
        foreach ($proc in (Get-AppProcesses)) {
            try { $proc.Kill() } catch { Write-Log ('kill failed: ' + $_.Exception.Message) }
        }
        $killDeadline = (Get-Date).AddSeconds(10)
        while ((Get-Date) -lt $killDeadline) {
            if ((Get-AppProcesses).Count -eq 0) { break }
            Start-Sleep -Milliseconds 300
        }
        if ((Get-AppProcesses).Count -gt 0) {
            Write-Log 'still running after kill, giving up'
            Write-State 'cancelled' 'app did not exit'
            exit 0
        }
    }

    Write-Log 'app exited'
    Start-Sleep -Milliseconds $openDelayMs

    $since = Get-Date
    Write-Log 'relaunching through explorer'
    try { $appLnk = Start-ViaShell } catch { Write-Log ('explorer route failed: ' + $_.Exception.Message) }
    $started = Wait-NewApp -TimeoutMs 25000 -Since $since

    if ($null -eq $started) {
        Write-Log 'no new process yet, retrying with direct Start-Process'
        $since = Get-Date
        try { Start-Process -FilePath $exe -WorkingDirectory ([IO.Path]::GetDirectoryName($exe)) | Out-Null }
        catch { Write-Log ('Start-Process failed: ' + $_.Exception.Message) }
        $started = Wait-NewApp -TimeoutMs 15000 -Since $since
    }

    if ($null -ne $started) {
        Write-Log ('relaunched ok, new pid=' + $started.Id)
        Write-State 'relaunched' ''
    }
    else {
        Write-Log 'relaunch failed: no new process appeared'
        Write-State 'launch-failed' ''
    }
    exit 0
}
catch {
    $message = $_.Exception.Message
    Write-Log ('helper error: ' + $message)
    Write-State 'launch-failed' $message
    exit 1
}
finally {
    foreach ($f in @($PayloadFile, $bootPath, $commitPath, $cancelPath, $lnkPath, $shortcutScriptPath, $appLnk)) {
        if (-not [string]::IsNullOrEmpty($f)) {
            try { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue } catch { }
        }
    }
}
