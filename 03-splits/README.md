# PoC: Splits Protocol

0xSplits — percentage-based revenue splitting. **Did not pass testing.**

## Why It Failed

- Not available on Polygon Amoy (our testnet)
- SDK gas estimation broken on Base Sepolia — `createSplit()` reverted with "replacement transaction underpriced"
- Percentage-based model doesn't fit our per-user absolute USDC rewards
- Would need to recalculate percentages and reconfigure the split every cycle

## Setup

```bash
npm install
cp ../.env.example ../.env
# Fill in BASE_SEPOLIA_RPC_URL and keys
```

## Scripts

```bash
# Attempted full flow on Base Sepolia (will fail at split creation)
npx tsx scripts/full-flow.ts
```

## Conclusion

Wrong pattern for our use case. Dropped in favor of 1inch CumulativeMerkleDrop.
