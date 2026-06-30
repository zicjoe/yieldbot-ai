# YieldBot AI

YieldBot AI is a standalone external AI-agent demo app for the Casper buildathon.

YieldBot is intentionally **not** a Magen3 page. It behaves like an independent autonomous treasury/yield agent that can connect to Magen3 as an optional external safety integration.

## Demo story

```text
YieldBot AI exists as an independent agent
→ User connects Casper Wallet
→ User connects Magen3 as “Magen3 Safety Gateway”
→ User gives YieldBot a blockchain task
→ YieldBot prepares the intended action
→ YieldBot calls the real Magen3 Agent Gateway API
→ Magen3 returns Allowed, Blocked, or Review Required
→ YieldBot obeys the response
→ Allowed actions request Casper Wallet signing
→ The signed deploy is submitted through Magen3 backend
→ The real deploy hash is automatically attached back to Magen3 audit
```

## Real Magen3 API integration

This app was wired from the latest Magen3 source. The external-agent flow uses these Magen3 endpoints:

```http
GET  /api/health
GET  /api/agent-gateway/spec
POST /api/agent-gateway/intents
POST /api/casper/send-deploy
POST /api/audit-logs/:id/execution-confirm
```

### Intent request shape

YieldBot sends structured action intents like this:

```json
{
  "source": "yieldbot-ai-external-agent",
  "agentId": "MAG-AGENT-001",
  "walletAddress": "connected-casper-public-key",
  "goal": "Stake 15 CSPR to trusted-validator-demo",
  "reason": "YieldBot prepared a staking intent from the user's treasury instruction.",
  "action": {
    "type": "Stake",
    "amount": 15,
    "asset": "CSPR",
    "target": "trusted-validator-demo",
    "targetType": "Trusted Contract"
  }
}
```

If Magen3 has `AGENT_GATEWAY_API_KEY` enabled, enter the same key in the YieldBot settings panel. YieldBot sends it as `x-magen3-agent-key`.

## Important safety behavior

YieldBot does **not** fake policy decisions.

YieldBot does **not** fake transaction hashes.

YieldBot does **not** hold a private key.

Blocked and Review Required decisions never show the signing button.

Allowed decisions show `Sign & Submit Approved Action`, then Casper Wallet must sign. The signed deploy is posted to Magen3 backend with `/api/casper/send-deploy`, and the returned deploy hash is sent back to the audit record through `/api/audit-logs/:id/execution-confirm`.

For the buildathon demo, the wallet signs a Magen3 execution-proof deploy against the Magen3 audit registry contract. This proves the user wallet approved an action after Magen3 approval without giving the agent custody of the key.

## Environment variables

Copy `.env.example` to `.env.local`:

```env
VITE_MAGEN3_API_BASE=http://localhost:8787
VITE_DEFAULT_AGENT_ID=MAG-AGENT-001
VITE_DEFAULT_GATEWAY_URL=http://localhost:8787
```

Optional fallback variables are available only if your Magen3 backend does not return Casper RPC/contract settings in `casperPayload`:

```env
VITE_CASPER_RPC_URL=https://node.testnet.casper.network/rpc
VITE_MAGEN3_CONTRACT_HASH=hash-your-magen3-audit-registry-contract-hash
```

The preferred setup is to configure `MAGEN3_CONTRACT_HASH`, `CASPER_RPC_URL`, and `CASPER_CHAIN_NAME` on the Magen3 backend so YieldBot receives them from the real gateway response.

## Local development

Start the Magen3 backend first, then run YieldBot as a separate app.

```powershell
cd C:\dev\yieldbot-ai
copy .env.example .env.local
pnpm install
pnpm dev
```

Open the Vite URL shown in the terminal, usually:

```text
http://localhost:5173
```

## Production build

```powershell
cd C:\dev\yieldbot-ai
pnpm build
pnpm preview
```

## Deployment

### Vercel

1. Push this app to GitHub.
2. Import the repo into Vercel.
3. Framework Preset: `Vite`.
4. Build Command: `pnpm build`.
5. Output Directory: `dist`.
6. Add environment variables:

```env
VITE_MAGEN3_API_BASE=https://YOUR-MAGEN3-BACKEND.up.railway.app
VITE_DEFAULT_AGENT_ID=MAG-AGENT-001
VITE_DEFAULT_GATEWAY_URL=https://YOUR-MAGEN3-BACKEND.up.railway.app
```

### Netlify

1. Import the GitHub repo.
2. Build command: `pnpm build`.
3. Publish directory: `dist`.
4. Add the same `VITE_` environment variables.

### Railway static deployment

1. Create a new Railway project from the YieldBot GitHub repo.
2. Set the build command to `pnpm build`.
3. Set the start command to `pnpm preview -- --host 0.0.0.0 --port $PORT`.
4. Add the same `VITE_` environment variables.

## Git commands

```powershell
cd C:\dev\yieldbot-ai
git init
git add .
git commit -m "feat: build standalone YieldBot AI gateway demo"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/yieldbot-ai.git
git push -u origin main
```

Commit description:

```text
Build a standalone Vite React TypeScript app for YieldBot AI as an independent treasury agent. Wire the Figma UI to the real Magen3 Agent Gateway endpoints, add Casper Wallet connection, enforce Allowed/Blocked/Review Required decisions before signing, submit approved signed deploys through Magen3, and automatically confirm the returned execution hash with Magen3 audit logs.
```
