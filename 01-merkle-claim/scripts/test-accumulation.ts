/**
 * Proves cumulative accumulation works across multiple rounds.
 *
 * Scenario:
 *   Round 1: Bob=$5.10, Alice=$5.05 → only Bob claims
 *   Round 2: Bob=$8.10 (+$3), Alice=$9.05 (+$4) → both claim
 *
 *   Expected: Bob gets $5.10 then $3.00. Alice gets $9.05 all at once.
 */
import { createPublicClient, createWalletClient, http, parseAbi, formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { polygonAmoy } from "viem/chains";
import { config } from "dotenv";
import { resolve } from "path";
import { execSync } from "child_process";
import { MerkleTree } from "merkletreejs";
import { keccak256, encodePacked } from "viem";
import { ADDRESSES } from "../../shared/test-data";

config({ path: resolve(import.meta.dirname, "../../.env") });

const RPC_URL = process.env.RPC_URL!;
const DEPLOYER_KEY = process.env.DEPLOYER_PRIVATE_KEY! as `0x${string}`;
const ALICE_KEY = process.env.ALICE_PRIVATE_KEY! as `0x${string}`;
const BOB_KEY = process.env.BOB_PRIVATE_KEY! as `0x${string}`;

const transport = http(RPC_URL);
const publicClient = createPublicClient({ chain: polygonAmoy, transport });
const deployerWallet = createWalletClient({ account: privateKeyToAccount(DEPLOYER_KEY), chain: polygonAmoy, transport });
const aliceWallet = createWalletClient({ account: privateKeyToAccount(ALICE_KEY), chain: polygonAmoy, transport });
const bobWallet = createWalletClient({ account: privateKeyToAccount(BOB_KEY), chain: polygonAmoy, transport });

const usdcAbi = parseAbi([
  "function mint(address to, uint256 amount) external",
  "function balanceOf(address account) view returns (uint256)",
]);
const distAbi = parseAbi([
  "function updateRoot(bytes32 _newRoot) external",
  "function claim(uint256 cumulativeAmount, bytes32[] calldata proof) external",
  "function claimed(address account) view returns (uint256)",
]);

function toUSDC(amount: number): bigint {
  return BigInt(Math.round(amount * 1e6));
}

function buildTree(rewards: Record<string, number>) {
  const entries = Object.entries(rewards).map(([addr, amt]) => ({
    address: addr as `0x${string}`,
    amount: toUSDC(amt),
  }));
  const leaves = entries.map((e) =>
    keccak256(encodePacked(["address", "uint256"], [e.address, e.amount]))
  );
  const tree = new MerkleTree(leaves, keccak256 as any, { sort: true });
  const root = tree.getHexRoot() as `0x${string}`;

  const proofs: Record<string, { amount: bigint; proof: `0x${string}`[] }> = {};
  for (let i = 0; i < entries.length; i++) {
    proofs[entries[i].address] = {
      amount: entries[i].amount,
      proof: tree.getHexProof(leaves[i]) as `0x${string}`[],
    };
  }
  return { root, proofs };
}

function forgeCreate(contract: string, constructorArgs?: string): string {
  const contractsDir = resolve(import.meta.dirname, "../contracts");
  let cmd = `cd ${contractsDir} && forge create src/${contract} --private-key ${DEPLOYER_KEY} --rpc-url ${RPC_URL} --broadcast --json`;
  if (constructorArgs) cmd += ` --constructor-args ${constructorArgs}`;
  return JSON.parse(execSync(cmd, { encoding: "utf-8" })).deployedTo;
}

async function main() {
  console.log("=== Accumulation Test — Multi-Round Claims ===\n");

  // Deploy fresh contracts
  console.log("Deploying fresh contracts...");
  const usdc = forgeCreate("MockUSDC.sol:MockUSDC") as `0x${string}`;
  const dist = forgeCreate("MerkleDistributor.sol:MerkleDistributor", usdc) as `0x${string}`;
  console.log(`  MockUSDC: ${usdc}`);
  console.log(`  Distributor: ${dist}`);

  // Fund distributor
  const mintHash = await deployerWallet.writeContract({
    address: usdc, abi: usdcAbi, functionName: "mint",
    args: [dist, toUSDC(100)],
  });
  await publicClient.waitForTransactionReceipt({ hash: mintHash });
  console.log("  Funded with 100 USDC\n");

  // ========== ROUND 1 ==========
  console.log("--- Round 1: Bob=$5.10, Alice=$5.05 ---");
  const round1 = buildTree({
    [ADDRESSES.bob]: 5.10,
    [ADDRESSES.alice]: 5.05,
  });

  let hash = await deployerWallet.writeContract({
    address: dist, abi: distAbi, functionName: "updateRoot",
    args: [round1.root],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log("  Root published");

  // Only Bob claims in round 1
  hash = await bobWallet.writeContract({
    address: dist, abi: distAbi, functionName: "claim",
    args: [round1.proofs[ADDRESSES.bob].amount, round1.proofs[ADDRESSES.bob].proof],
  });
  await publicClient.waitForTransactionReceipt({ hash });

  let bobBal = await publicClient.readContract({ address: usdc, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.bob as `0x${string}`] });
  let aliceBal = await publicClient.readContract({ address: usdc, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.alice as `0x${string}`] });
  console.log(`  Bob claimed:   ${formatUnits(bobBal, 6)} USDC (expected: 5.1)`);
  console.log(`  Alice skipped: ${formatUnits(aliceBal, 6)} USDC (expected: 0)`);

  // ========== ROUND 2 ==========
  console.log("\n--- Round 2: Bob=$8.10 (+$3), Alice=$9.05 (+$4) ---");
  const round2 = buildTree({
    [ADDRESSES.bob]: 8.10,   // cumulative
    [ADDRESSES.alice]: 9.05, // cumulative (never claimed, gets everything)
  });

  hash = await deployerWallet.writeContract({
    address: dist, abi: distAbi, functionName: "updateRoot",
    args: [round2.root],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log("  New root published");

  // Both claim in round 2
  hash = await bobWallet.writeContract({
    address: dist, abi: distAbi, functionName: "claim",
    args: [round2.proofs[ADDRESSES.bob].amount, round2.proofs[ADDRESSES.bob].proof],
  });
  await publicClient.waitForTransactionReceipt({ hash });

  hash = await aliceWallet.writeContract({
    address: dist, abi: distAbi, functionName: "claim",
    args: [round2.proofs[ADDRESSES.alice].amount, round2.proofs[ADDRESSES.alice].proof],
  });
  await publicClient.waitForTransactionReceipt({ hash });

  bobBal = await publicClient.readContract({ address: usdc, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.bob as `0x${string}`] });
  aliceBal = await publicClient.readContract({ address: usdc, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.alice as `0x${string}`] });

  const bobClaimed = await publicClient.readContract({ address: dist, abi: distAbi, functionName: "claimed", args: [ADDRESSES.bob as `0x${string}`] });
  const aliceClaimed = await publicClient.readContract({ address: dist, abi: distAbi, functionName: "claimed", args: [ADDRESSES.alice as `0x${string}`] });

  console.log(`  Bob total received:   ${formatUnits(bobBal, 6)} USDC (expected: 8.1 = 5.1 + 3.0)`);
  console.log(`  Alice total received: ${formatUnits(aliceBal, 6)} USDC (expected: 9.05 = all at once)`);
  console.log(`  Bob claimed on-chain:   ${formatUnits(bobClaimed, 6)}`);
  console.log(`  Alice claimed on-chain: ${formatUnits(aliceClaimed, 6)}`);

  // Verify
  console.log("\n=== Results ===");
  const bobOk = Number(bobBal) / 1e6 === 8.1;
  const aliceOk = Number(aliceBal) / 1e6 === 9.05;
  console.log(`  Bob:   ${bobOk ? "PASS" : "FAIL"} — got delta correctly across 2 claims`);
  console.log(`  Alice: ${aliceOk ? "PASS" : "FAIL"} — got full accumulation in 1 claim`);
  console.log(`\n  Overall: ${bobOk && aliceOk ? "ALL PASS" : "SOME FAILED"}`);
}

main().catch(console.error);
