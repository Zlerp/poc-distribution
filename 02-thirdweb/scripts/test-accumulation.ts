/**
 * Tests whether Thirdweb Airdrop handles our referral accumulation pattern:
 *
 *   Round 1: Bob earns $5.10, Alice earns $5.05
 *            Bob claims. Alice doesn't.
 *
 *   Round 2: Bob earns $3.00 more (cumulative $8.10)
 *            Alice earns $4.00 more (cumulative $9.05)
 *            Both should be able to claim their new amounts.
 *
 * Key question: Can Alice get her full $9.05 if she skipped round 1?
 * And can Bob get just his $3.00 delta?
 *
 * Thirdweb tracks "has this address claimed for this root" (boolean),
 * NOT "how much has this address claimed total" (cumulative).
 * This test exposes whether that works for our use case.
 */
import {
  createThirdwebClient,
  getContract,
  sendTransaction,
  waitForReceipt,
  defineChain,
} from "thirdweb";
import {
  generateMerkleTreeInfoERC20,
  saveSnapshot,
  setMerkleRoot,
  claimERC20,
} from "thirdweb/extensions/airdrop";
import { privateKeyToAccount } from "thirdweb/wallets";
import { config } from "dotenv";
import { resolve } from "path";
import { ADDRESSES } from "../../shared/test-data";
import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  formatUnits,
} from "viem";
import { privateKeyToAccount as viemPrivateKeyToAccount } from "viem/accounts";
import { polygonAmoy } from "viem/chains";

config({ path: resolve(import.meta.dirname, "../../.env") });

const SECRET_KEY = process.env.THIRDWEB_SECRET_KEY!;
const RPC_URL = process.env.RPC_URL!;
const DEPLOYER_KEY = process.env.DEPLOYER_PRIVATE_KEY! as `0x${string}`;

const client = createThirdwebClient({ secretKey: SECRET_KEY });
const amoy = defineChain(80002);

const deployerAccount = privateKeyToAccount({ client, privateKey: DEPLOYER_KEY });
const aliceAccount = privateKeyToAccount({ client, privateKey: process.env.ALICE_PRIVATE_KEY! as `0x${string}` });
const bobAccount = privateKeyToAccount({ client, privateKey: process.env.BOB_PRIVATE_KEY! as `0x${string}` });

const transport = http(RPC_URL);
const viemDeployer = viemPrivateKeyToAccount(DEPLOYER_KEY);
const viemWallet = createWalletClient({ account: viemDeployer, chain: polygonAmoy, transport });
const publicClient = createPublicClient({ chain: polygonAmoy, transport });

// Reuse existing deployed contracts
const USDC_ADDRESS = "0x2b964c102fa57728ade8cbaf6a37150870211168" as `0x${string}`;
const AIRDROP_ADDRESS = "0x1c41EBf5384ea7407ff1F9Af0B8130127f0cEBfc";

const mockUsdcAbi = parseAbi([
  "function mint(address to, uint256 amount) external",
  "function balanceOf(address account) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);

const airdropContract = getContract({ client, chain: amoy, address: AIRDROP_ADDRESS });

async function getBalance(addr: string): Promise<number> {
  const bal = await publicClient.readContract({
    address: USDC_ADDRESS, abi: mockUsdcAbi, functionName: "balanceOf",
    args: [addr as `0x${string}`],
  });
  return Number(bal) / 1e6;
}

async function publishRound(rewards: Record<string, number>, resetClaims: boolean) {
  const snapshot = Object.entries(rewards).map(([address, amount]) => ({
    recipient: address,
    amount: amount.toString(),
  }));

  const { merkleRoot, snapshotUri } = await generateMerkleTreeInfoERC20({
    contract: airdropContract,
    snapshot,
    tokenAddress: USDC_ADDRESS,
  });

  try {
    const saveTx = saveSnapshot({
      contract: airdropContract,
      merkleRoot: merkleRoot as string,
      snapshotUri: snapshotUri as string,
    });
    await waitForReceipt(await sendTransaction({ account: deployerAccount, transaction: saveTx }));
  } catch (e: any) {
    if (e.message?.includes("already saved")) {
      // Same root as before, snapshot already on IPFS — skip
    } else {
      throw e;
    }
  }

  const setRootTx = setMerkleRoot({
    contract: airdropContract,
    token: USDC_ADDRESS,
    tokenMerkleRoot: merkleRoot as `0x${string}`,
    resetClaimStatus: resetClaims,
  });
  await waitForReceipt(await sendTransaction({ account: deployerAccount, transaction: setRootTx }));

  return merkleRoot;
}

async function claim(account: any, label: string): Promise<boolean> {
  try {
    const tx = claimERC20({
      contract: airdropContract,
      tokenAddress: USDC_ADDRESS,
      recipient: account.address,
    });
    await waitForReceipt(await sendTransaction({ account, transaction: tx }));
    return true;
  } catch (e: any) {
    console.log(`    ${label} claim failed: ${e.shortMessage || e.message}`);
    return false;
  }
}

async function main() {
  console.log("=== Thirdweb Accumulation Test ===\n");

  // Fund: mint more USDC to deployer and max-approve
  const mintHash = await viemWallet.writeContract({
    address: USDC_ADDRESS, abi: mockUsdcAbi, functionName: "mint",
    args: [viemDeployer.address, 1000n * 1_000_000n], gas: 100_000n,
  });
  await publicClient.waitForTransactionReceipt({ hash: mintHash });

  const approveHash = await viemWallet.writeContract({
    address: USDC_ADDRESS, abi: mockUsdcAbi, functionName: "approve",
    args: [AIRDROP_ADDRESS as `0x${string}`, BigInt("0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff")],
    gas: 100_000n,
  });
  await publicClient.waitForTransactionReceipt({ hash: approveHash });

  // Record starting balances (may have leftovers from previous tests)
  const bobStart = await getBalance(ADDRESSES.bob);
  const aliceStart = await getBalance(ADDRESSES.alice);
  console.log(`Starting balances: Bob=${bobStart}, Alice=${aliceStart}\n`);

  // ========================================
  // TEST A: resetClaimStatus=false (append mode)
  // ========================================
  console.log("=== Test A: resetClaimStatus=false ===");
  console.log("Can we add new rewards without losing unclaimed ones?\n");

  // Round 1: Bob=$5.10, Alice=$5.05
  console.log("--- Round 1: Bob=$5.10, Alice=$5.05 ---");
  await publishRound({
    [ADDRESSES.bob]: 5.10,
    [ADDRESSES.alice]: 5.05,
  }, true); // reset first to start clean
  console.log("  Root published (with reset)");

  // Bob claims round 1
  await claim(bobAccount, "Bob");
  console.log(`  Bob balance: ${await getBalance(ADDRESSES.bob) - bobStart} USDC (expected: 5.1)`);
  console.log(`  Alice balance: ${await getBalance(ADDRESSES.alice) - aliceStart} USDC (expected: 0 — she skipped)`);

  // Round 2: Bob=$3.00 more, Alice=$4.00 more
  // With resetClaimStatus=false, Bob can't claim again on the old root
  // We publish a NEW root with new amounts
  console.log("\n--- Round 2: Bob=$3.00, Alice=$9.05 (cumulative) ---");
  console.log("  Using resetClaimStatus=false...");
  await publishRound({
    [ADDRESSES.bob]: 3.00,    // just the delta
    [ADDRESSES.alice]: 9.05,  // cumulative (she never claimed)
  }, false);
  console.log("  New root published (no reset)");

  // Both claim round 2
  const bobR2 = await claim(bobAccount, "Bob");
  const aliceR2 = await claim(aliceAccount, "Alice");

  const bobTotal = await getBalance(ADDRESSES.bob) - bobStart;
  const aliceTotal = await getBalance(ADDRESSES.alice) - aliceStart;

  console.log(`\n  Bob total received: ${bobTotal} USDC`);
  console.log(`  Alice total received: ${aliceTotal} USDC`);

  if (bobR2 && aliceR2) {
    console.log("\n  Result: Both claimed on new root.");
    console.log(`  Bob got delta ($3) after claiming $5.10 in round 1: ${bobTotal === 8.1 ? "PASS" : "FAIL (got " + bobTotal + ")"}`);
    console.log(`  Alice got full cumulative ($9.05) in one claim: ${aliceTotal === 9.05 ? "PASS" : "FAIL (got " + aliceTotal + ")"}`);
  } else {
    console.log("\n  Result: Some claims failed.");
    console.log("  This means Thirdweb can't handle our accumulation pattern with resetClaimStatus=false.");

    // Try Test B: resetClaimStatus=true
    console.log("\n\n=== Test B: resetClaimStatus=true ===");
    console.log("Reset claims each round and publish cumulative amounts.\n");
    console.log("Problem: If Bob claimed $5.10 in round 1 and we reset + publish $8.10,");
    console.log("Bob would get $8.10 AGAIN (total $13.20 instead of $8.10).");
    console.log("This means we'd need to publish DELTAS only, and users who miss a round lose those tokens.");
    console.log("\nConclusion: Thirdweb does NOT support cumulative claims natively.");
    console.log("Each round is independent. Unclaimed amounts from previous rounds are lost");
    console.log("unless the backend manually carries them forward into the next snapshot.");
  }

  console.log("\n=== Summary ===");
  console.log(`Bob total:  ${bobTotal} USDC`);
  console.log(`Alice total: ${aliceTotal} USDC`);
}

main().catch(console.error);
