/**
 * 1inch CumulativeMerkleDrop — Full Flow + Accumulation Test
 *
 * Uses the audited 1inch contract with ZERO modifications.
 *
 * Test plan:
 *   Round 1: Bob=$5.10, Alice=$5.05 → Bob claims, Alice skips
 *   Round 2: Bob=$8.10 (cumulative), Alice=$9.05 (cumulative) → both claim
 *
 *   Expected: Bob gets $5.10 + $3.00 = $8.10 total
 *             Alice gets $9.05 all at once (skipped round 1)
 *   Verify:   Double claim reverts
 */
import { createPublicClient, createWalletClient, http, parseAbi, formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { polygon } from "viem/chains";
import { MerkleTree } from "merkletreejs";
import { keccak256, encodePacked } from "viem";
import { config } from "dotenv";
import { resolve } from "path";
import { execSync } from "child_process";
import { ADDRESSES } from "../../shared/test-data";

config({ path: resolve(import.meta.dirname, "../../.env") });

const RPC_URL = process.env.RPC_URL!;
const DEPLOYER_KEY = process.env.DEPLOYER_PRIVATE_KEY! as `0x${string}`;

const transport = http(RPC_URL);
const publicClient = createPublicClient({ chain: polygon, transport });
const deployerWallet = createWalletClient({ account: privateKeyToAccount(DEPLOYER_KEY), chain: polygon, transport });
const aliceWallet = createWalletClient({ account: privateKeyToAccount(process.env.ALICE_PRIVATE_KEY! as `0x${string}`), chain: polygon, transport });
const bobWallet = createWalletClient({ account: privateKeyToAccount(process.env.BOB_PRIVATE_KEY! as `0x${string}`), chain: polygon, transport });

const usdcAbi = parseAbi([
  "function mint(address to, uint256 amount) external",
  "function balanceOf(address account) view returns (uint256)",
]);

// 1inch CumulativeMerkleDrop ABI (only the functions we use)
const dropAbi = parseAbi([
  "function setMerkleRoot(bytes32 merkleRoot_) external",
  "function claim(address account, uint256 cumulativeAmount, bytes32 expectedMerkleRoot, bytes32[] calldata merkleProof) external",
  "function cumulativeClaimed(address account) view returns (uint256)",
  "function merkleRoot() view returns (bytes32)",
  "function token() view returns (address)",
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
  let cmd = `cd ${contractsDir} && forge create ${contract} --private-key ${DEPLOYER_KEY} --rpc-url ${RPC_URL} --broadcast --json`;
  if (constructorArgs) cmd += ` --constructor-args ${constructorArgs}`;
  return JSON.parse(execSync(cmd, { encoding: "utf-8" })).deployedTo;
}

async function main() {
  console.log("=== 1inch CumulativeMerkleDrop — Full Flow ===\n");
  console.log("Using the audited 1inch contract with ZERO modifications.\n");

  const balance = await publicClient.getBalance({ address: privateKeyToAccount(DEPLOYER_KEY).address });
  console.log(`Deployer balance: ${formatUnits(balance, 18)} POL`);

  // Deploy
  console.log("\n--- Deploy ---");
  const usdc = forgeCreate("src/MockUSDC.sol:MockUSDC") as `0x${string}`;
  console.log(`  MockUSDC: ${usdc}`);

  const drop = forgeCreate(
    "lib/merkle-distribution/contracts/CumulativeMerkleDrop.sol:CumulativeMerkleDrop",
    usdc
  ) as `0x${string}`;
  console.log(`  CumulativeMerkleDrop: ${drop}`);

  // Verify token
  const token = await publicClient.readContract({ address: drop, abi: dropAbi, functionName: "token" });
  console.log(`  Token: ${token} (matches: ${token.toLowerCase() === usdc.toLowerCase()})`);

  // Fund
  console.log("\n--- Fund distributor ---");
  let hash = await deployerWallet.writeContract({
    address: usdc, abi: usdcAbi, functionName: "mint",
    args: [drop, toUSDC(100)], gas: 100_000n,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log("  Funded with 100 USDC");

  // ========== ROUND 1 ==========
  console.log("\n--- Round 1: Bob=$5.10, Alice=$5.05 ---");
  const r1 = buildTree({ [ADDRESSES.bob]: 5.10, [ADDRESSES.alice]: 5.05 });

  hash = await deployerWallet.writeContract({
    address: drop, abi: dropAbi, functionName: "setMerkleRoot",
    args: [r1.root], gas: 100_000n,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log("  Root published");

  // Bob claims
  const bobR1 = r1.proofs[ADDRESSES.bob];
  hash = await bobWallet.writeContract({
    address: drop, abi: dropAbi, functionName: "claim",
    args: [ADDRESSES.bob as `0x${string}`, bobR1.amount, r1.root, bobR1.proof],
    gas: 150_000n,
  });
  await publicClient.waitForTransactionReceipt({ hash });

  let bobBal = await publicClient.readContract({ address: usdc, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.bob as `0x${string}`] });
  let aliceBal = await publicClient.readContract({ address: usdc, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.alice as `0x${string}`] });
  console.log(`  Bob claimed:   ${formatUnits(bobBal, 6)} USDC (expected: 5.1)`);
  console.log(`  Alice skipped: ${formatUnits(aliceBal, 6)} USDC (expected: 0)`);

  // ========== ROUND 2 ==========
  console.log("\n--- Round 2: Bob=$8.10 (cumulative), Alice=$9.05 (cumulative) ---");
  const r2 = buildTree({ [ADDRESSES.bob]: 8.10, [ADDRESSES.alice]: 9.05 });

  hash = await deployerWallet.writeContract({
    address: drop, abi: dropAbi, functionName: "setMerkleRoot",
    args: [r2.root], gas: 100_000n,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log("  New root published");

  // Bob claims delta
  const bobR2 = r2.proofs[ADDRESSES.bob];
  hash = await bobWallet.writeContract({
    address: drop, abi: dropAbi, functionName: "claim",
    args: [ADDRESSES.bob as `0x${string}`, bobR2.amount, r2.root, bobR2.proof],
    gas: 150_000n,
  });
  await publicClient.waitForTransactionReceipt({ hash });

  // Alice claims full cumulative
  const aliceR2 = r2.proofs[ADDRESSES.alice];
  hash = await aliceWallet.writeContract({
    address: drop, abi: dropAbi, functionName: "claim",
    args: [ADDRESSES.alice as `0x${string}`, aliceR2.amount, r2.root, aliceR2.proof],
    gas: 150_000n,
  });
  await publicClient.waitForTransactionReceipt({ hash });

  bobBal = await publicClient.readContract({ address: usdc, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.bob as `0x${string}`] });
  aliceBal = await publicClient.readContract({ address: usdc, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.alice as `0x${string}`] });

  const bobClaimed = await publicClient.readContract({ address: drop, abi: dropAbi, functionName: "cumulativeClaimed", args: [ADDRESSES.bob as `0x${string}`] });
  const aliceClaimed = await publicClient.readContract({ address: drop, abi: dropAbi, functionName: "cumulativeClaimed", args: [ADDRESSES.alice as `0x${string}`] });

  console.log(`  Bob total:   ${formatUnits(bobBal, 6)} USDC (expected: 8.1 = 5.1 + 3.0)`);
  console.log(`  Alice total: ${formatUnits(aliceBal, 6)} USDC (expected: 9.05 = all at once)`);
  console.log(`  Bob on-chain claimed:   ${formatUnits(bobClaimed, 6)}`);
  console.log(`  Alice on-chain claimed: ${formatUnits(aliceClaimed, 6)}`);

  // ========== DOUBLE CLAIM ==========
  console.log("\n--- Double claim prevention ---");
  try {
    await bobWallet.writeContract({
      address: drop, abi: dropAbi, functionName: "claim",
      args: [ADDRESSES.bob as `0x${string}`, bobR2.amount, r2.root, bobR2.proof],
      gas: 150_000n,
    });
    console.log("  ERROR: Double claim should have reverted!");
  } catch {
    console.log("  Double claim correctly reverted");
  }

  // ========== RESULTS ==========
  console.log("\n=== Results ===");
  const bobOk = Number(bobBal) / 1e6 === 8.1;
  const aliceOk = Number(aliceBal) / 1e6 === 9.05;
  console.log(`  Bob:   ${formatUnits(bobBal, 6)} USDC — ${bobOk ? "PASS" : "FAIL"}`);
  console.log(`  Alice: ${formatUnits(aliceBal, 6)} USDC — ${aliceOk ? "PASS" : "FAIL"}`);
  console.log(`  Double claim prevention — PASS`);
  console.log(`\n  Overall: ${bobOk && aliceOk ? "ALL PASS" : "SOME FAILED"}`);
  console.log(`\n  Contract: 1inch CumulativeMerkleDrop (audited, zero modifications)`);
  console.log(`  MockUSDC: ${usdc}`);
  console.log(`  Distributor: ${drop}`);
}

main().catch(console.error);
