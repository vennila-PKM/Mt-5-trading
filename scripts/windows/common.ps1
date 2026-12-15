# Shared by start-gateway.ps1 and start-tunnel.ps1: run a program forever, restart it when it exits,
# keep its output in %LOCALAPPDATA%\Trader\logs. Only one copy of each launcher runs at a time.

$ErrorActionPreference = 'Stop'

function Get-TraderLogDir {
    $dir = Join-Path $env:LOCALAPPDATA 'Trader\logs'
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    return $dir
}

function Write-LauncherLog([string]$Path, [string]$Message) {
    try { Add-Content -Path $Path -Value ('{0}  {1}' -f (Get-Date -Format 's'), $Message) -Encoding UTF8 } catch { }
}

function Invoke-Forever {
    param(
        [Parameter(Mandatory)] [string]$Name,          # used for log file names and the single-instance lock
        [Parameter(Mandatory)] [scriptblock]$Prepare,  # returns @{ FilePath; ArgumentList; WorkingDirectory } or $null to wait
        [scriptblock]$IsOrphan,                        # given a Win32_Process, true if it is this program left running
        [int]$MaxDelaySeconds = 300
    )
    $lock = New-Object System.Threading.Mutex($false, "Local\Trader-$Name-launcher")
    try {
        if (-not $lock.WaitOne(0)) { return }  # another launcher is running
    } catch [System.Threading.AbandonedMutexException] {
        # The previous launcher was killed; the lock is ours now.
    }

    $logDir = Get-TraderLogDir
    $launcherLog = Join-Path $logDir "$Name-launcher.log"

    # We hold the lock, so no other launcher is running: a copy of the program still running was left
    # behind by a launcher that was killed (ending a launcher does not end what it started).
    if ($IsOrphan) {
        Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and (& $IsOrphan $_) } | ForEach-Object {
            Write-LauncherLog $launcherLog "stopping $Name left over from an earlier launcher (pid $($_.ProcessId))"
            # Not the whole process tree: the MT5 terminal started by the gateway keeps running.
            Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
        }
        Start-Sleep -Seconds 1
    }

    $delay = 5
    while ($true) {
        try {
            $run = & $Prepare $launcherLog
            if (-not $run) { Start-Sleep -Seconds 60; continue }
            $out = Join-Path $logDir "$Name.out.log"
            $err = Join-Path $logDir "$Name.log"
            # Keep the previous run's output for diagnosis, start the new one fresh.
            foreach ($f in $out, $err) {
                if (Test-Path $f) {
                    try { Move-Item -Force $f "$f.prev" } catch { Write-LauncherLog $launcherLog "could not keep $f ($($_.Exception.Message))" }
                }
            }
            Write-LauncherLog $launcherLog "starting $Name"
            $started = Get-Date
            $p = Start-Process -FilePath $run.FilePath -ArgumentList $run.ArgumentList -WorkingDirectory $run.WorkingDirectory `
                -NoNewWindow -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
            $null = $p.Handle  # keeps the handle open so ExitCode is available after the process ends
            $p.WaitForExit()
            $code = $p.ExitCode
        } catch {
            $started = Get-Date
            $code = "launcher error: $($_.Exception.Message)"
        }
        # Back off when it keeps failing quickly (e.g. a configuration error), reset after a long run.
        if (((Get-Date) - $started).TotalMinutes -ge 5) { $delay = 5 } else { $delay = [Math]::Min($delay * 2, $MaxDelaySeconds) }
        Write-LauncherLog $launcherLog "$Name exited ($code); restarting in $delay s"
        Start-Sleep -Seconds $delay
    }
}
