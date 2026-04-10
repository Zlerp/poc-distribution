import { REFERRAL_RATES, FEE_BIPS, type Trade, type CumulativeRewards } from "./types";

// Addresses from .env
export const ADDRESSES = {
  deployer: "0x71bBC2B70a91f9Ce98c4f26A6192aD63Fe1f347e",
  alice: "0x550Ac1A8B7A28a48834C4d195252D5E95B8dCE7B",
  bob: "0x2f43F259b0D3222e72af86d29701F53Cd199978e",
  charlie: "0xDEd16db34375c822ce9CE7082527e414aDfd62B6",
};

// Referral chain: Alice → Bob → Charlie
// Alice referred Bob (Alice is tier2 referrer for Charlie's trades)
// Bob referred Charlie (Bob is tier1 referrer for Charlie's trades)
// Alice is tier1 referrer for Bob's trades

export const TRADES: Trade[] = [
  // Charlie trades at Elite tier (10 bips)
  {
    trader: ADDRESSES.charlie,
    feeTier: "elite",
    fillSizeUsdc: 1000,
    feeBips: FEE_BIPS.elite,
    feeUsdc: 1000 * (FEE_BIPS.elite / 10000), // $1.00
  },
  {
    trader: ADDRESSES.charlie,
    feeTier: "elite",
    fillSizeUsdc: 5000,
    feeBips: FEE_BIPS.elite,
    feeUsdc: 5000 * (FEE_BIPS.elite / 10000), // $5.00
  },
  {
    trader: ADDRESSES.charlie,
    feeTier: "elite",
    fillSizeUsdc: 2500,
    feeBips: FEE_BIPS.elite,
    feeUsdc: 2500 * (FEE_BIPS.elite / 10000), // $2.50
  },
  // Bob trades at Whale tier (7 bips)
  {
    trader: ADDRESSES.bob,
    feeTier: "whale",
    fillSizeUsdc: 10000,
    feeBips: FEE_BIPS.whale,
    feeUsdc: 10000 * (FEE_BIPS.whale / 10000), // $7.00
  },
];

// Referral mapping: trader address → { tier1 referrer, tier2 referrer }
export const REFERRAL_MAP: Record<string, { tier1: string; tier2?: string }> = {
  [ADDRESSES.charlie]: {
    tier1: ADDRESSES.bob, // Bob referred Charlie
    tier2: ADDRESSES.alice, // Alice referred Bob (2 levels up)
  },
  [ADDRESSES.bob]: {
    tier1: ADDRESSES.alice, // Alice referred Bob
    // No tier2 — Alice has no referrer
  },
};

// Compute cumulative rewards from trades + referral map
export function computeRewards(): CumulativeRewards {
  const rewards: CumulativeRewards = {};

  for (const trade of TRADES) {
    const referral = REFERRAL_MAP[trade.trader];
    if (!referral) continue;

    // Tier 1: 60% of platform fee
    const tier1Reward = trade.feeUsdc * REFERRAL_RATES.tier1;
    rewards[referral.tier1] = (rewards[referral.tier1] || 0) + tier1Reward;

    // Tier 2: 10% of platform fee
    if (referral.tier2) {
      const tier2Reward = trade.feeUsdc * REFERRAL_RATES.tier2;
      rewards[referral.tier2] = (rewards[referral.tier2] || 0) + tier2Reward;
    }
  }

  return rewards;
}

// Expected results for assertions:
// Bob:   $0.60 + $3.00 + $1.50 = $5.10 (tier1 from Charlie's 3 trades)
// Alice: $0.10 + $0.50 + $0.25 + $4.20 = $5.05 (tier2 from Charlie + tier1 from Bob)
export const EXPECTED_REWARDS: CumulativeRewards = {
  [ADDRESSES.bob]: 5.1,
  [ADDRESSES.alice]: 5.05,
};

// Sanity check
const computed = computeRewards();
for (const [addr, expected] of Object.entries(EXPECTED_REWARDS)) {
  const actual = computed[addr];
  if (Math.abs(actual - expected) > 0.001) {
    throw new Error(`Reward mismatch for ${addr}: expected ${expected}, got ${actual}`);
  }
}
