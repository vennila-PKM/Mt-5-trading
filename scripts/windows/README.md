# Start at Windows logon

These scripts keep the gateway and the Cloudflare tunnel running on the gateway PC. The gateway
starts the MT5 terminal itself.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\install-autostart.ps1              # install or update, and start now
powershell -ExecutionPolicy Bypass -File scripts\windows\install-autostart.ps1 -NoTunnel    # gateway only
powershell -ExecutionPolicy Bypass -File scripts\windows\install-autostart.ps1 -Uninstall   # stop and remove
```

- **Two scheduled tasks** in the Task Scheduler folder `Trader` run at logon of the user who
  installed them: `Trader gateway` (`start-gateway.ps1`) and `Trader tunnel` (`start-tunnel.ps1`).
  No administrator rights are needed.
- **The tunnel token stays in its file,** not in a Windows service or a task setting:
  `%USERPROFILE%\.cloudflared\trader-tunnel-token.txt`.
- **No window.** Each launcher runs under `conhost.exe --headless`. With Windows Terminal as the
  default console, a hidden PowerShell still opens a window, and closing that window would stop it.
- **Restarts:** each launcher restarts its program when it exits. It waits 5 s at first and
  doubles the wait while the program keeps failing quickly, up to 5 minutes.
- **Leftovers:** a launcher that was killed leaves its program running. The next launcher stops
  that leftover first. Installing, updating or removing stops the launchers and their programs,
  but never the MT5 terminal; the gateway attaches to it again.
- **Logs:** `%LOCALAPPDATA%\Trader\logs`.
  - `gateway.log` and `tunnel.log` hold the current run's output; `*.prev` holds the run before.
  - `*-launcher.log` records each start and stop.

## Limits

- **Logon needed:** nothing runs until someone logs in after Windows starts. The MT5 terminal
  needs a desktop session, so a service that runs before logon is not an option.
- **Sleep:** the PC must not sleep. Check Windows' power settings, especially on battery.
- **One gateway at a time:** the gateway launcher treats any `python -m gateway` as its own
  leftover and stops it, including one started by hand for development.
