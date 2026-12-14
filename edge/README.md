# Edge: public HTTPS address for the gateway (Cloudflare, free plan)

```
phone ──https / wss──▶ Worker trader-gateway.mt5-edge.workers.dev ──Workers VPC──▶ Cloudflare Tunnel ──▶ cloudflared on the gateway PC ──▶ http://127.0.0.1:8000 (gateway)
```

The free setup has no domain and no open router ports, and the gateway itself is unchanged: it
still listens on `127.0.0.1:8000` with plain HTTP.

- **Worker** (`src/index.ts`): passes every request to the gateway unchanged, the `Authorization`
  header and WebSocket upgrades included. It returns a 502 `gateway_unreachable` when the PC or
  the tunnel is offline. The gateway still checks the access token on every request.
- **Workers VPC service** `trader-gateway` (ID in `wrangler.jsonc`) points to `127.0.0.1`, HTTP
  port `8000`, through tunnel `trader-gateway`.
- **Tunnel connector:** `cloudflared` runs on the gateway PC and dials out to Cloudflare. It needs
  the tunnel token. **The token is a secret.** It lives only in
  `C:\Users\<you>\.cloudflared\trader-tunnel-token.txt` on the gateway PC, never in this
  repository.

In the app, enter `https://trader-gateway.mt5-edge.workers.dev` as the gateway address, together
with the usual access token.

## Running the tunnel

The tunnel works only while `cloudflared` runs on the gateway PC. To start it by hand:

```powershell
& "C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --no-autoupdate run --token-file "$env:USERPROFILE\.cloudflared\trader-tunnel-token.txt"
```

To start it with Windows instead, open PowerShell **as administrator** and run:

```powershell
& "C:\Program Files (x86)\cloudflared\cloudflared.exe" service install (Get-Content "$env:USERPROFILE\.cloudflared\trader-tunnel-token.txt")
```

The gateway itself must be running too (`apps/gateway`, `python -m gateway`), and so must the MT5
terminal.

## Deploying the Worker

```powershell
cd edge
npm install
npx wrangler login --scopes account:read user:read workers:write workers_scripts:write workers_tail:read connectivity:admin
npx wrangler deploy
```

Tests: `npm test`. They need no dependencies; CI runs them.

## Limits and notes

- **Free plan:** Workers allow 100,000 requests a day. Workers VPC is free while it is in beta;
  Cloudflare may change that.
- **Privacy:** Cloudflare terminates HTTPS, so traffic (access token, account data, orders) is
  readable on Cloudflare's servers before it enters the tunnel.
- **Exposure:** anyone who knows the address can reach the gateway's open endpoints (`/health`,
  `/docs`). Everything else needs the access token.
- **Offline PC:** when the gateway PC sleeps, loses its network or is switched off, the app shows
  the gateway as unreachable. The live stream reconnects by itself when the PC is back.
- **Changing the address:** the address comes from the Worker name (`trader-gateway`) and the
  account's workers.dev subdomain (`mt5-edge`). The subdomain can be renamed in the dashboard
  (Workers & Pages → your subdomain). Changing either changes the address entered in the app.
