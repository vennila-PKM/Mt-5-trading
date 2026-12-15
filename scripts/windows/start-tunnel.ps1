# Runs the Cloudflare Tunnel connector (see edge/README.md) and restarts it if it stops.
# The token is read from a file on this PC; it is a secret and never goes in the repository.
# Started at logon by the "Trader\Trader tunnel" scheduled task (install-autostart.ps1).
param([string]$TokenFile = (Join-Path $env:USERPROFILE '.cloudflared\trader-tunnel-token.txt'))
. (Join-Path $PSScriptRoot 'common.ps1')

$isOrphan = { param($p) $p.Name -eq 'cloudflared.exe' -and $p.CommandLine -like "*--token-file*$TokenFile*" }

Invoke-Forever -Name 'tunnel' -IsOrphan $isOrphan -Prepare {
    param($launcherLog)
    $exe = @("${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe", "$env:ProgramFiles\cloudflared\cloudflared.exe") |
        Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $exe) {
        Write-LauncherLog $launcherLog 'cloudflared is not installed (winget install --id Cloudflare.cloudflared)'
        return $null
    }
    if (-not (Test-Path $TokenFile)) {
        Write-LauncherLog $launcherLog "no tunnel token file at $TokenFile"
        return $null
    }
    @{
        FilePath         = $exe
        ArgumentList     = @('tunnel', '--no-autoupdate', 'run', '--token-file', "`"$TokenFile`"")
        WorkingDirectory = Split-Path $TokenFile
    }
}
