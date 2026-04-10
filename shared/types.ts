export type FeeTier = "trader" | "pro" | "elite" | "whale" | "legend";

export const FEE_BIPS: Record<FeeTier, number> = {
  trader: 25,
  pro: 15,
  elite: 10,
  whale: 7,
  legend: 5,
};

export const REFERRAL_RATES = {
  tier1: 0.6, // 60% of platform fee to direct referrer
  tier2: 0.1, // 10% of platform fee to referrer's referrer
};

export interface Trade {
  trader: string; // address
  feeTier: FeeTier;
  fillSizeUsdc: number;
  feeBips: number;
  feeUsdc: number;
}

export interface ReferralReward {
  address: string;
  amount: number; // USDC
}

export interface CumulativeRewards {
  [address: string]: number; // address → total USDC owed
}
