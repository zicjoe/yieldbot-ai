# YieldBot AI

YieldBot AI is a standalone external treasury/yield agent demo. Magen3 is used only as an external safety gateway.

## Magen3 Integration

Copy these from the registered YieldBot agent in Magen3:

- Gateway URL, for example `https://magen3-production.up.railway.app/api/agent-gateway/intents`
- Agent ID, for example `MAG-AGENT-...`
- API key, shown once when issued or rotated
- Trusted recipient wallet for the real `5 CSPR` demo transfer

YieldBot identifies itself with Agent ID + API key. The connected Casper Wallet is the execution wallet.

For the real allowed demo, set your Magen3 policy so this trusted recipient wallet is allowed/trusted and the max transaction limit is above `5 CSPR`.

## Casper Wallet Signing

After Magen3 returns `Allowed`, click `Sign & Submit Approved Transfer`.

YieldBot opens Casper Wallet by calling the browser extension provider and signing the approved deploy. If the UI says it is waiting for Casper Wallet but no popup appears:

- Unlock Casper Wallet.
- Click the Casper Wallet extension icon in the browser toolbar.
- Confirm the site is connected to `localhost`.
- Retry the signing button.

YieldBot does not hold a private key. The connected Casper Wallet must approve the transaction.

## Real Transfer Implementation

The approved demo transfer uses the current Casper JS SDK transfer helper:

```text
makeCsprTransferDeploy
```

YieldBot builds a real `5 CSPR` transfer deploy, asks Casper Wallet to sign it, submits the signed deploy through Magen3, then sends the returned hash back to the Magen3 audit log.

## Run

```powershell
cd C:\dev\yieldbot-ai
pnpm install
pnpm dev
```

## Build

```powershell
pnpm build
```

## Deploy

```text
Build command: pnpm build
Output directory: dist
```
