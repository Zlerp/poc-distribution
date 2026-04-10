# PoC: Thirdweb Airdrop

Thirdweb's pre-audited Airdrop contract. No Solidity — deployed via SDK. Claims are cycle-based, not cumulative. Backend must track unclaimed amounts between cycles.

## Setup

```bash
# 1. Install deps
npm install

# 2. Get a Thirdweb API key (free)
# https://thirdweb.com/dashboard/settings/api-keys
# Add THIRDWEB_SECRET_KEY to ../.env

# 3. Configure environment
cp ../.env.example ../.env
# Fill in: RPC_URL, keys, THIRDWEB_SECRET_KEY
```

## Scripts

### Deploy + Basic Claim

```bash
npx tsx scripts/full-flow.ts
```

Deploys MockUSDC + Thirdweb Airdrop contract, generates Merkle tree via SDK, uploads snapshot to IPFS, sets root, both referrers claim.

### Cycle-Based Accumulation Test

```bash
npx tsx scripts/cycle-poc.ts
```

Simulates 2 payout cycles:
1. Cycle 1: B claims $5.10, A skips
2. Cycle 2: Backend carries A's unclaimed $5.05 forward + $4.00 new. B gets $3.00 new.
3. Both claim in cycle 2.

Shows the workaround needed for Thirdweb's lack of native cumulative claims.

### Claim Using Existing Contracts

```bash
npx tsx scripts/claim-flow.ts
```

Reuses already-deployed contracts (saves gas on redeploy). Good for iterating on the claim flow.

### Debug Claim

```bash
npx tsx scripts/debug-claim.ts
```

Fetches proofs manually and attempts a single claim. For debugging proof/snapshot issues.

## Key Limitation

Thirdweb tracks claims as boolean (yes/no), not cumulative. Each cycle is independent:
- `resetClaimStatus: true` → everyone can claim again but previously claimed users get double-paid unless you only include new amounts
- `resetClaimStatus: false` → users who already claimed can never claim again, even with a new root

The workaround: backend computes deltas (new rewards + any unclaimed from previous cycles) and publishes per-cycle snapshots.

## Deployed (Polygon Mainnet)

- Thirdweb Airdrop: [`0x2d100c2fE21FE44dE36817C67d539cA90c1Cf4a7`](https://polygonscan.com/address/0x2d100c2fE21FE44dE36817C67d539cA90c1Cf4a7)
- MockUSDC: [`0x8D894176C48AE63A99b60EB19EF9237471FCdd06`](https://polygonscan.com/address/0x8D894176C48AE63A99b60EB19EF9237471FCdd06)
