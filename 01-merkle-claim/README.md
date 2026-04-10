# PoC: Custom Merkle Distributor

Custom cumulative Merkle distributor using OpenZeppelin's MerkleProof library. Same pattern as the 1inch contract but written from scratch — **not audited**. Use `04-1inch/` for production.

## Setup

```bash
# 1. Install TypeScript deps
npm install

# 2. Foundry deps are in lib/ — just build
cd contracts && forge build && cd ..

# 3. Configure environment
cp ../.env.example ../.env
# Fill in: RPC_URL, DEPLOYER_PRIVATE_KEY, ALICE/BOB/CHARLIE keys
```

## Scripts

### Unit Tests (no network needed)

```bash
cd contracts && forge test -vv
```

Tests: basic claim, double claim revert, cumulative updates, invalid proof revert, owner-only root updates.

### Generate Merkle Tree

```bash
npx tsx scripts/generate-tree.ts
```

Outputs the Merkle root and proofs for the test scenario from `../shared/test-data.ts`.

### Deploy + Full Test

```bash
npx tsx scripts/full-flow.ts
```

Deploys MockUSDC + MerkleDistributor, funds, publishes root, claims for both referrers, verifies amounts.

### Accumulation Test

```bash
npx tsx scripts/test-accumulation.ts
```

Deploys fresh contracts, runs 2-round test proving cumulative claims work (B claims round 1, A skips, both claim round 2).

## Contracts

- `src/MockUSDC.sol` — mintable ERC20 with 6 decimals (test only)
- `src/MerkleDistributor.sol` — cumulative claim pattern (~67 lines)

## Deployed (Polygon Amoy testnet)

- MerkleDistributor: `0x9F647bD45311818E7a576E470500Da99b232a7b8`
- MockUSDC: `0x85DC4916ca24e5b73a44473c3113504C06634e83`
