# PoC: 1inch CumulativeMerkleDrop

Audited contract deployed as-is with zero modifications. Cumulative claims — users claim whenever they want, contract sends the delta between what's owed and what's already been withdrawn.

[Audit report (MixBytes)](https://github.com/mixbytes/audits_public/blob/master/1inch/Cumulative%20Merkle%20Drop/README.md) — 0 critical, 0 major on the 256-bit version.

## Setup

```bash
# 1. Install TypeScript deps
npm install

# 2. Install Foundry contract deps
cd contracts
forge install 1inch/merkle-distribution
forge install 1inch/solidity-utils
forge install OpenZeppelin/openzeppelin-contracts
forge build
cd ..

# 3. Configure environment
cp ../.env.example ../.env
# Fill in: RPC_URL, DEPLOYER_PRIVATE_KEY, ALICE/BOB/CHARLIE keys
```

## Scripts

### Deploy + Full Test (fresh contracts)

Deploys MockUSDC + CumulativeMerkleDrop, runs 2-round accumulation test:

```bash
npx tsx scripts/full-flow.ts
```

What it does:
1. Deploys MockUSDC and CumulativeMerkleDrop via `forge create`
2. Funds the distributor with 100 MockUSDC
3. **Round 1:** Publishes root with `{ B: $5.10, A: $5.05 }`. B claims, A skips.
4. **Round 2:** Publishes root with `{ B: $8.10, A: $9.05 }`. Both claim.
5. Verifies B got $3.00 delta, A got $9.05 in one shot
6. Verifies double claim reverts

### Walkthrough (uses existing contracts)

Runs a small incremental test on already-deployed contracts:

```bash
npx tsx scripts/walkthrough.ts
```

Shows before/after state, publishes a new root with small rewards, claims for 3 addresses, and verifies every amount matches.

## Contract

[CumulativeMerkleDrop.sol](https://github.com/1inch/merkle-distribution/blob/master/contracts/CumulativeMerkleDrop.sol) — located at `lib/merkle-distribution/contracts/`.

**Deploy:** `forge create lib/merkle-distribution/contracts/CumulativeMerkleDrop.sol:CumulativeMerkleDrop --constructor-args <USDC_ADDRESS>`

**Key functions:**
- `setMerkleRoot(bytes32)` — owner publishes a new cumulative snapshot
- `claim(address, uint256, bytes32, bytes32[])` — user claims with proof
- `cumulativeClaimed(address)` — view how much an address has withdrawn

## Merkle Tree Generation

The tree is built off-chain using `merkletreejs`:

```typescript
import { MerkleTree } from "merkletreejs";
import { keccak256, encodePacked } from "viem";

const leaves = rewards.map(r =>
  keccak256(encodePacked(["address", "uint256"], [r.address, r.amount]))
);
const tree = new MerkleTree(leaves, keccak256, { sort: true });
const root = tree.getHexRoot();
const proof = tree.getHexProof(leaves[i]);
```

See `../shared/test-data.ts` for the reward computation logic.

## Deployed (Polygon Mainnet)

- CumulativeMerkleDrop: [`0x3e6d4C18848f7D3e8B72A3162aE25406A4Bb84d9`](https://polygonscan.com/address/0x3e6d4C18848f7D3e8B72A3162aE25406A4Bb84d9)
- MockUSDC: [`0x13148A825Bbc1dC00d1DC964afcb83d11Ce12448`](https://polygonscan.com/address/0x13148A825Bbc1dC00d1DC964afcb83d11Ce12448)
