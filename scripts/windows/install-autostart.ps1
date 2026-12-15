# Starts the gateway (and with it the MT5 terminal) and the Cloudflare tunnel whenever you log in to
# Windows, and starts them now. Scheduled tasks for your own user: no administrator rights needed.
#
#   powershell -ExecutionPolicy Bypass -File scripts\windows\install-autostart.ps1              # install / update and start
#   powershell -ExecutionPolicy Bypass -File scripts\windows\install-autostart.ps1 -NoTunnel    # gateway only
#   powershell -ExecutionPolicy Bypass -File scripts\windows\install-autostart.ps1 -Uninstall   # stop and remove both
#
# Logs: %LOCALAPPDATA%\Trader\logs
param([switch]$Uninstall, [switch]$NoTunnel)
$ErrorActionPreference = 'Stop'

$folder = '\Trader\'
$user = "$env:USERDOMAIN\$env:USERNAME"
$tasks = [ordered]@{
    'Trader gateway' = 'start-gateway.ps1'
    'Trader tunnel'  = 'start-tunnel.ps1'
}
# The program each launcher runs, recognised by its command line.
$programs = @{
    'Trader gateway' = { param($p) $p.Name -eq 'python.exe' -and $p.CommandLine -match '\s-m\s+gateway(\s|$)' }
    'Trader tunnel'  = { param($p) $p.Name -eq 'cloudflared.exe' -and $p.CommandLine -like '*trader-tunnel-token*' }
}

function Stop-TraderTask([string]$Name) {
    # Stop the launcher, then the program it runs (ending the task alone would leave that running).
    # The MT5 terminal, started by the gateway, is left running; the gateway attaches to it again.
    $script = $tasks[$Name]
    $all = Get-CimInstance Win32_Process
    $all | Where-Object { $_.Name -eq 'powershell.exe' -and $_.CommandLine -like "*scripts\windows\$script*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    $all | Where-Object { & $programs[$Name] $_ } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    $task = Get-ScheduledTask -TaskPath $folder -TaskName $Name -ErrorAction SilentlyContinue
    if (-not $task) { return $false }
    Stop-ScheduledTask -TaskPath $folder -TaskName $Name
    return $true
}

foreach ($name in $tasks.Keys) {
    $existed = Stop-TraderTask $name
    if ($Uninstall -or ($NoTunnel -and $name -eq 'Trader tunnel')) {
        if ($existed) {
            Unregister-ScheduledTask -TaskPath $folder -TaskName $name -Confirm:$false
            Write-Host "Removed $name"
        }
        continue
    }
    $script = Join-Path $PSScriptRoot $tasks[$name]
    # conhost --headless gives the launcher a console without any window. With Windows Terminal as the
    # default console, "-WindowStyle Hidden" alone still opens a window, and closing it stops the launcher.
    $action = New-ScheduledTaskAction -Execute 'conhost.exe' `
        -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$script`"" -WorkingDirectory $PSScriptRoot
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
        -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskPath $folder -TaskName $name -Action $action -Trigger $trigger -Principal $principal `
        -Settings $settings -Description 'Trader app: started at logon (scripts/windows/install-autostart.ps1)' -Force | Out-Null
    Start-ScheduledTask -TaskPath $folder -TaskName $name
    Write-Host "Installed and started $name"
}
if (-not $Uninstall) { Write-Host "Logs: $(Join-Path $env:LOCALAPPDATA 'Trader\logs')" }
