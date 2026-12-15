# Reaching the gateway from a phone (HTTPS)

The gateway holds the access token for a live trading terminal and can place orders on it. Anything
between the phone and the gateway must be encrypted. This page describes the ways to do that and what
each one needs.

## What works today

- **Default:** the gateway listens on `127.0.0.1:8000`, plain HTTP, reachable from this PC only.
  The Android emulator reaches it as `http://10.0.2.2:8000`. Development builds, and the
  `preview-emulator` release build, allow plain HTTP for this (see [push-setup.md](push-setup.md)).
- **Real phones with a release build accept only HTTPS** with a certificate from a public
  certificate authority. Android blocks plain HTTP in release builds. It also rejects self-signed
  certificates unless the app is built to trust that one certificate, and the app is not built that
  way.
- **The gateway refuses to start** on a network address (`GATEWAY_HOST=0.0.0.0`, a LAN or VPN
  address, a host name) without a certificate. The only exception is when
  `GATEWAY_ALLOW_INSECURE_HTTP=1` is set; then it prints a warning at start-up.
- **The app** accepts `https://` addresses. The live stream then uses `wss://` on its own.

## In use: Cloudflare, free plan

The gateway is reachable at `https://trader-gateway.mt5-edge.workers.dev`:
- a Cloudflare Worker forwards each request through Workers VPC;
- a Cloudflare Tunnel carries it to `cloudflared` on the gateway PC;
- `cloudflared` passes it to the gateway on `127.0.0.1:8000`.

This needs no domain, no open ports and no change to the gateway. Setup, running and limits are
in [edge/README.md](../edge/README.md). The options below remain the ways to move to your own
domain or a VPN.

## Options

| | A. HTTPS reverse proxy with a domain | B. Certificate in the gateway | C. Private network (VPN) |
|---|---|---|---|
| Reachable from | anywhere | anywhere | phones that have joined the VPN |
| Needs | a domain name, inbound ports 80 and 443 to the machine, a proxy such as Caddy | a domain name, a certificate for it (e.g. win-acme or certbot), the gateway port open inbound | a VPN account (e.g. Tailscale) and its app on the phone and the gateway machine |
| Certificate renewal | automatic | gateway restart after each renewal (it loads the files once) | automatic with `tailscale serve` |
| Gateway settings | unchanged (`127.0.0.1`) | `GATEWAY_HOST=0.0.0.0`, `GATEWAY_TLS_CERT`, `GATEWAY_TLS_KEY` | unchanged (`127.0.0.1`) |
| Open to the internet | yes; the token is the only lock | yes; the token is the only lock | no |

### A. Reverse proxy (recommended when the gateway must be reachable from anywhere)

The gateway stays on `127.0.0.1`. The proxy, on the same machine, terminates HTTPS and gets its
certificates by itself. A complete Caddyfile looks like this; it passes WebSockets through as well:

```
gateway.example.com {
    reverse_proxy 127.0.0.1:8000
}
```

The domain's DNS record must point at the machine's public IP address. Ports 80 and 443 must
reach it: a firewall rule on a VPS, or port forwarding on a home router. A home connection usually
changes its public address from time to time, so it would also need dynamic DNS.

### B. Certificate in the gateway

Use this when no proxy can run. Point the gateway at PEM files:

```
GATEWAY_HOST=0.0.0.0
GATEWAY_TLS_CERT=C:\certs\gateway.example.com-chain.pem
GATEWAY_TLS_KEY=C:\certs\gateway.example.com-key.pem
```

- The certificate file must contain the full chain.
- The key must not have a password.
- The gateway checks that the two files belong together at start-up and stops with a message if
  they do not.

The key is a secret: keep it outside the repository. The `.gitignore` already excludes `*.pem` and
`*.key`.

### C. Private network

The gateway is not reachable from the internet at all. With Tailscale:
1. Enable HTTPS for the tailnet in its admin console.
2. Run `tailscale serve --bg 8000` on the gateway machine.
3. Enter `https://<machine>.<tailnet>.ts.net` in the app.

Tailscale supplies a publicly trusted certificate for that name, so the gateway settings stay
unchanged.

Plain HTTP to a VPN address (`GATEWAY_HOST=100.x.y.z`, `GATEWAY_ALLOW_INSECURE_HTTP=1`) is
encrypted by the VPN. A release build of the app still refuses it, so it is only useful with
development builds.

## Whichever option

- **Access token:** use a random token of at least 32 characters (see `.env.example`). Change it in
  `.env` and in the app if it may have leaked. The gateway does not limit login attempts. A token
  of that length cannot be guessed, but a short or reused one could be.
- **What an exposed gateway exposes:** `/health` answers without the token, and so does the API
  description at `/docs` when `GATEWAY_DOCS=1`. Neither returns account data.
- **Where it runs:** the machine must run the MT5 terminal, so it is Windows. On this PC, the
  gateway works only while the PC is on and logged in. A Windows VPS runs continuously. Serving
  several accounts at once needs one terminal per account; see
  [decisions.md](decisions.md) item 6.
