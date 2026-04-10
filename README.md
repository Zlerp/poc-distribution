# Referral Fee Distribution — PoC

Proof-of-concept implementations for distributing referral rewards (USDC) on Polygon using Merkle claim contracts.

## Winner: 1inch CumulativeMerkleDrop

Audited contract, zero modifications, cumulative claims. See `04-1inch/` for the implementation and live test results on Polygon mainnet.

## Setup

```bash
cp .env.example .env
# Fill in wallet private keys and RPC URL
```

Generate fresh test wallets:
```bash
cast wallet new  # deployer
cast wallet new  # referrer A
cast wallet new  # referrer B
cast wallet new  # trader C
```

## PoCs

### 04-1inch (recommended)

1inch CumulativeMerkleDrop — audited, cumulative claims, deploy as-is.

```bash
cd 04-1inch

# Install deps
npm install

# Install Foundry dependencies (already in lib/)
cd contracts && forge build && cd ..

# Run full flow + accumulation test on Polygon mainnet
npx tsx scripts/full-flow.ts

# Run live walkthrough with small amounts
npx tsx scripts/walkthrough.ts
```

### 01-merkle-claim

Custom MerkleDistributor using OpenZeppelin — same pattern as 1inch but our own code (not audited).

```bash
cd 01-merkle-claim
npm install
cd contracts && forge test -vv  # unit tests (no network needed)
npx tsx scripts/full-flow.ts     # deploy + claim on testnet/mainnet
```

### 02-thirdweb

Thirdweb Airdrop contract — pre-audited, no Solidity, but no native cumulative claims.

```bash
cd 02-thirdweb
npm install
npx tsx scripts/cycle-poc.ts  # cycle-based distribution test
```

Requires `THIRDWEB_SECRET_KEY` in `.env`.

### 03-splits

Splits Protocol — percentage-based splitting. Did not pass testing (SDK gas issues, wrong pattern for our use case).

## Test Scenario

All PoCs use the same test data from `shared/test-data.ts`:

```
Referral chain: A → B → C
Commission: 60% tier 1, 10% tier 2

C trades at 10 bips: $1,000 + $5,000 + $2,500
B trades at 7 bips: $10,000

Expected rewards:
  B: $5.10 (60% of C's fees)
  A: $5.05 (10% of C's fees + 60% of B's fee)
```

## Deployed Contracts (Polygon Mainnet)

**1inch PoC:**
- CumulativeMerkleDrop: `0x3e6d4C18848f7D3e8B72A3162aE25406A4Bb84d9`
- MockUSDC: `0x13148A825Bbc1dC00d1DC964afcb83d11Ce12448`

**Thirdweb PoC:**
- Airdrop: `0x2d100c2fE21FE44dE36817C67d539cA90c1Cf4a7`
- MockUSDC: `0x8D894176C48AE63A99b60EB19EF9237471FCdd06`
