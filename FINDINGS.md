# Referral Reward Distribution — PoC Findings

We tested three approaches for distributing referral rewards (USDC) to referrers on Polygon. Two made it through full end-to-end testing on mainnet.

---

## What We Tested

Same scenario across all tests:

```
Referral chain: Referrer A → Referrer B → Trader C

Trader C fills 3 orders at Elite tier (10 bips):
  $1,000 + $5,000 + $2,500 → fees: $1.00 + $5.00 + $2.50

Referrer B fills 1 order at Whale tier (7 bips):
  $10,000 → fee: $7.00

Rewards owed:
  Referrer B: $5.10  (60% of Trader C's fees)
  Referrer A: $5.05  (10% of Trader C's fees + 60% of Referrer B's fee)
```

The key test: Referrer B claims in round 1, Referrer A doesn't. In round 2 both earn more. Does Referrer A get everything owed, and does Referrer B get just the new amount?

---

## Results

### 1inch CumulativeMerkleDrop

**Status: PASS — all tests on Polygon mainnet**

Deployed the [1inch audited contract](https://github.com/1inch/merkle-distribution) with zero modifications.

| Test | Result |
|------|--------|
| Basic claim (both users) | PASS |
| Accumulation (B claims round 1, A skips, both claim round 2) | PASS |
| Double claim prevention | PASS |
| Correct delta calculation (B gets $3.00, not $8.10) | PASS |
| A gets full $9.05 in one claim after skipping round 1 | PASS |

**How it works:**
- Each Merkle root contains cumulative totals (not per-round amounts)
- Contract stores one number per user: `cumulativeClaimed[address]`
- On claim: sends `cumulativeAmount - alreadyClaimed`
- New root published whenever rewards change — users claim whenever they want

**Contracts deployed (Polygon mainnet):**
- MockUSDC: `0x13148A825Bbc1dC00d1DC964afcb83d11Ce12448`
- CumulativeMerkleDrop: `0x3e6d4C18848f7D3e8B72A3162aE25406A4Bb84d9`

---

### Thirdweb Airdrop

**Status: PASS — all tests on Polygon mainnet (with workaround)**

Deployed Thirdweb's pre-audited [Airdrop contract](https://thirdweb.com/thirdweb.eth/Airdrop) via their SDK. No Solidity.

| Test | Result |
|------|--------|
| Basic claim (both users) | PASS |
| Accumulation (native cumulative) | FAIL — `AirdropAlreadyClaimed` error |
| Accumulation (cycle-based with backend tracking) | PASS |
| Double claim prevention | PASS (built-in per cycle) |

**How it works:**
- Each cycle: backend computes unclaimed + new rewards per user
- Publishes a fresh snapshot via Thirdweb SDK (uploads to IPFS)
- Sets new Merkle root with `resetClaimStatus: true`
- Users claim during that cycle
- Backend records who claimed and carries unclaimed amounts forward

**The catch:** Thirdweb tracks "did this address claim?" (yes/no), not "how much did they claim?" (cumulative). So the backend has to do the accounting — track unclaimed amounts between cycles and include them in the next snapshot.

**Contracts deployed (Polygon mainnet):**
- MockUSDC: `0x8D894176C48AE63A99b60EB19EF9237471FCdd06`
- Thirdweb Airdrop: `0x2d100c2fE21FE44dE36817C67d539cA90c1Cf4a7`

---

### Splits Protocol

**Status: PARTIAL FAIL — could not complete on testnet**

| Test | Result |
|------|--------|
| Contract deploy (MockUSDC) | PASS |
| Split creation | FAIL — SDK gas estimation broken on Base Sepolia |

Not available on Polygon (testnet or mainnet for Amoy). SDK had gas pricing issues. Percentage-based splitting doesn't fit our per-user absolute reward amounts. Dropped from consideration.

---

## Comparison

| | 1inch Cumulative | Thirdweb Airdrop | Splits |
|---|---|---|---|
| **Tested on** | Polygon mainnet | Polygon mainnet | Base Sepolia (failed) |
| **Custom Solidity** | None — deploy as-is | None — deploy via SDK | N/A |
| **Audited** | Yes | Yes | Yes (but couldn't test) |
| **Claim anytime** | Yes | No — per cycle | N/A |
| **Cumulative claims** | Native (on-chain) | Manual (backend tracks) | N/A |
| **Backend work** | Compute totals, build tree, publish root | Same + track unclaimed + manage cycles | N/A |
| **Dependencies** | None after deploy | Thirdweb SDK + API key | Splits SDK |
| **On Polygon** | Yes | Yes | Mainnet only, no testnet |
| **Deploy cost** | ~0.05 POL | ~0.2 POL | N/A |
| **Claim cost** | ~0.003 POL | ~0.005 POL | N/A |

---

## What The Backend Needs To Do (Either Approach)

Both approaches need the same core backend work:

1. **Compute rewards** — query `fee_events` + `referrals` tables, calculate commissions per referrer
2. **Build Merkle tree** — hash `(address, amount)` pairs, generate root + proofs
3. **Publish root on-chain** — call `setMerkleRoot()` on the distributor contract
4. **Fund the contract** — transfer USDC from treasury to cover new rewards
5. **Serve proofs** — API endpoint that returns the proof for a given address (so the frontend can submit the claim tx)

The difference is step 2:

- **1inch:** amounts in the tree are cumulative totals that only go up
- **Thirdweb:** amounts are per-cycle payouts, backend must track what was previously claimed and compute deltas

---

## Recommendation

**For "claim anytime" UX:** 1inch CumulativeMerkleDrop. Deploy once, publish roots as often as you want, users claim whenever. The contract handles all the accounting.

**For "no contract deployment" requirement:** Thirdweb Airdrop. Deploy via SDK, no Solidity, but you're managing claim cycles and unclaimed tracking in your backend. Also adds Thirdweb SDK as a runtime dependency.

**For scheduled payouts (biweekly/monthly):** Either works. Thirdweb is simpler if you're already committed to fixed payout windows. 1inch is simpler if you might want to change the schedule later or let users claim on their own time.

---

## Deployed Contracts

All on Polygon mainnet (chain 137).

**1inch PoC:**
- MockUSDC: `0x13148A825Bbc1dC00d1DC964afcb83d11Ce12448`
- CumulativeMerkleDrop: `0x3e6d4C18848f7D3e8B72A3162aE25406A4Bb84d9`

**Thirdweb PoC:**
- MockUSDC: `0x8D894176C48AE63A99b60EB19EF9237471FCdd06`
- Thirdweb Airdrop: `0x2d100c2fE21FE44dE36817C67d539cA90c1Cf4a7`

**Test wallets (generic labels, no real identities):**
- Deployer: `0x71bBC2B70a91f9Ce98c4f26A6192aD63Fe1f347e`
- Referrer A: `0x550Ac1A8B7A28a48834C4d195252D5E95B8dCE7B`
- Referrer B: `0x2f43F259b0D3222e72af86d29701F53Cd199978e`
