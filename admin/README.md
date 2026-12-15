# Admin panel (Cloudflare, free plan)

A web panel for the people who look after the trading account. It's at
`https://trader-admin.mt5-edge.workers.dev`.

```
browser ──Cloudflare Access sign-in──▶ Worker trader-admin ──Workers VPC──▶ tunnel ──▶ gateway (127.0.0.1:8000)
                                         │  checks the person's role, records every change
                                         └─ AdminStore (Durable Object, SQLite): people, activity
```

## What it shows

| Section | Viewer | Operator | Owner |
|---|---|---|---|
| Overview: account, terminal, gateway, push | see | see | see |
| Positions & orders | see | close positions, cancel orders | same |
| History (deals, results) | see | see | see |
| Price alerts | see | add, delete | same |
| Notifications | see | see | see |
| Phones registered for push | see | remove | same |
| Logs (gateway, tunnel; tokens blanked out) | see | see | see |
| Activity (who changed what) | see | see | see |
| People | – | – | add, change role, remove |

The panel cannot place orders or log in to accounts. It shows the account currently logged in to
the gateway PC's MT5 terminal.

## How access works

1. **Sign-in:** Cloudflare Access protects the whole hostname. People sign in with a one-time
   code sent to their email; Access allows up to 50 people on the free plan.
2. **Invitation:** the Worker checks Access's signed token (`Cf-Access-Jwt-Assertion`, RS256,
   audience and issuer) on every API request. The person must also be an owner (the
   `OWNER_EMAILS` secret) or have been added under **People**. Anyone else gets "not invited".
3. **Roles and changes:** each API route names its least role. Every change is recorded in
   **Activity**. Changes also need the request header `X-Trader-Admin: 1`; other sites cannot set
   it, which blocks cross-site requests.
4. **The gateway token:** it is a Worker secret (`GATEWAY_TOKEN`). The browser never sees it.

## Setup

1. Deploy and set the secrets:
   ```powershell
   cd admin
   npm install
   npx wrangler deploy
   # each command asks for the value
   npx wrangler secret put GATEWAY_TOKEN    # the gateway's GATEWAY_API_TOKEN
   npx wrangler secret put OWNER_EMAILS     # comma-separated emails that are always owners
   ```
2. **Cloudflare Access** (dashboard):
   1. Open **Zero Trust**: choose a team name and the Free plan. Cloudflare may ask for payment
      details; it does not charge for the Free plan.
   2. Add a login method: **Zero Trust → Integrations → Identity providers → Add new → One-time
      PIN**.
   3. Protect the Worker: **Workers & Pages → trader-admin → Settings → Domains & Routes →
      workers.dev → Enable Cloudflare Access**.
   4. Open the policy at **Zero Trust → Access controls → Applications → trader-admin**. Allow
      sign-in by One-time PIN for **Everyone** (the panel decides who is invited), or for a list of
      emails.
   5. Copy the team domain (`https://<team>.cloudflareaccess.com`) and the **Application Audience
      (AUD) tag** into `TEAM_DOMAIN` and `POLICY_AUD` in `wrangler.jsonc`, then deploy again.

Until step 2 is done, the API answers `503 not_configured` to everything.

**This deployment:** the team is `mt5-edge` and the Access application is `trader-admin`; its
domain and AUD tag are already in `wrangler.jsonc`. They were created with Cloudflare's `cf` CLI
(`npx cf@latest`) instead of the dashboard, which did not ask for payment details. To change who
is always an owner, run `npx wrangler secret put OWNER_EMAILS` again.

## Tests

`npm test` needs no dependencies; CI runs it. The tests cover:
- token checking: signature, issuer, audience, expiry, key rotation;
- invitations and roles;
- protection against cross-site requests;
- the fixed list of gateway calls and input checks;
- the activity record.
