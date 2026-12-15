# Runs the gateway (apps/gateway) and restarts it if it stops. The gateway starts the MT5 terminal itself.
# Started at logon by the "Trader\Trader gateway" scheduled task (install-autostart.ps1).
. (Join-Path $PSScriptRoot 'common.ps1')

$gatewayDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..\apps\gateway')).Path
$env:PYTHONUNBUFFERED = '1'

# Any python running "-m gateway" would hold port 8000; with the launcher lock held it is a leftover.
$isOrphan = { param($p) $p.Name -eq 'python.exe' -and $p.CommandLine -match '\s-m\s+gateway(\s|$)' }

Invoke-Forever -Name 'gateway' -IsOrphan $isOrphan -Prepare {
    param($launcherLog)
    $python = Join-Path $gatewayDir '.venv\Scripts\python.exe'
    if (-not (Test-Path $python)) {
        Write-LauncherLog $launcherLog "no Python environment at $python (see apps/gateway/README.md, Setup)"
        return $null
    }
    @{ FilePath = $python; ArgumentList = @('-m', 'gateway'); WorkingDirectory = $gatewayDir }
}
