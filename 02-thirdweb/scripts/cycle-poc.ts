/**
 * Thirdweb Airdrop — Cycle-Based Distribution PoC
 *
 * Shows the proper pattern for using Thirdweb with recurring referral payouts:
 *
 *   Cycle 1: Bob=$5.10, Alice=$5.05 → Bob claims, Alice skips
 *   Cycle 2: Bob earns $3.00 more, Alice earns $4.00 more
 *            Backend computes: Bob unclaimed=$0 + new=$3.00 = $3.00
 *                              Alice unclaimed=$5.05 + new=$4.00 = $9.05
 *            Publish new snapshot with deltas, reset claims
 *
 *   Expected: Bob gets $5.10 + $3.00 = $8.10 total
 *             Alice gets $9.05 all at once in cycle 2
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
import { privateKeyToAccount as viemPKtoAccount } from "viem/accounts";
import { polygon } from "viem/chains";
import { execSync } from "child_process";

config({ path: resolve(import.meta.dirname, "../../.env") });

const SECRET_KEY = process.env.THIRDWEB_SECRET_KEY!;
const RPC_URL = process.env.RPC_URL!;
const DEPLOYER_KEY = process.env.DEPLOYER_PRIVATE_KEY! as `0x${string}`;

const client = createThirdwebClient({ secretKey: SECRET_KEY });
const polygonChain = defineChain(137);

const deployerAccount = privateKeyToAccount({ client, privateKey: DEPLOYER_KEY });
const aliceAccount = privateKeyToAccount({ client, privateKey: process.env.ALICE_PRIVATE_KEY! as `0x${string}` });
const bobAccount = privateKeyToAccount({ client, privateKey: process.env.BOB_PRIVATE_KEY! as `0x${string}` });

const transport = http(RPC_URL);
const viemDeployer = viemPKtoAccount(DEPLOYER_KEY);
const viemWallet = createWalletClient({ account: viemDeployer, chain: polygon, transport });
const publicClient = createPublicClient({ chain: polygon, transport });

const usdcAbi = parseAbi([
  "function mint(address to, uint256 amount) external",
  "function balanceOf(address account) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);

function forgeCreate(contract: string): string {
  const contractsDir = resolve(import.meta.dirname, "../../04-1inch/contracts");
  const cmd = `cd ${contractsDir} && forge create src/${contract} --private-key ${DEPLOYER_KEY} --rpc-url ${RPC_URL} --broadcast --json`;
  return JSON.parse(execSync(cmd, { encoding: "utf-8" })).deployedTo;
}

async function getBalance(usdc: string, addr: string): Promise<number> {
  const bal = await publicClient.readContract({
    address: usdc as `0x${string}`, abi: usdcAbi, functionName: "balanceOf",
    args: [addr as `0x${string}`],
  });
  return Number(bal) / 1e6;
}

async function main() {
  console.log("=== Thirdweb Airdrop — Cycle-Based Distribution ===\n");
  console.log("Using Thirdweb's pre-audited Airdrop contract.\n");

  const balance = await publicClient.getBalance({ address: viemDeployer.address });
  console.log(`Deployer balance: ${formatUnits(balance, 18)} POL`);

  // Deploy MockUSDC via forge
  console.log("\n--- Deploy ---");
  let usdc: `0x${string}`;
  try {
    usdc = forgeCreate("MockUSDC.sol:MockUSDC") as `0x${string}`;
  } catch {
    // If forge fails (nonce collision), use last deployed one
    usdc = "0x2269a818d6581dE9F731a0922eb96cFC59f6255f" as `0x${string}`;
  }
  console.log(`  MockUSDC: ${usdc}`);

  // Deploy Thirdweb Airdrop
  const airdropAddr = await deployPublishedContract({
    client, chain: polygonChain, account: deployerAccount,
    contractId: "Airdrop",
    contractParams: { _defaultAdmin: deployerAccount.address },
  });
  console.log(`  Airdrop: ${airdropAddr}`);

  const airdropContract = getContract({ client, chain: polygonChain, address: airdropAddr });

  // Mint and approve
  let hash = await viemWallet.writeContract({
    address: usdc, abi: usdcAbi, functionName: "mint",
    args: [viemDeployer.address, 1000n * 1_000_000n], gas: 100_000n,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  hash = await viemWallet.writeContract({
    address: usdc, abi: usdcAbi, functionName: "approve",
    args: [airdropAddr as `0x${string}`, BigInt("0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff")],
    gas: 100_000n,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log("  Funded and approved");

  // Simulate a DB that tracks unclaimed rewards
  const claimed: Record<string, number> = {
    [ADDRESSES.bob]: 0,
    [ADDRESSES.alice]: 0,
  };

  // ========== CYCLE 1 ==========
  console.log("\n--- Cycle 1: Bob=$5.10, Alice=$5.05 ---");
  const cycle1Rewards = { [ADDRESSES.bob]: 5.10, [ADDRESSES.alice]: 5.05 };

  // Compute what each user should receive this cycle (new rewards + unclaimed)
  const cycle1Snapshot = Object.entries(cycle1Rewards).map(([addr, amount]) => ({
    recipient: addr,
    amount: (amount + (claimed[addr] ? 0 : 0)).toString(), // no prior unclaimed
  }));

  let { merkleRoot, snapshotUri } = await generateMerkleTreeInfoERC20({
    contract: airdropContract, snapshot: cycle1Snapshot, tokenAddress: usdc,
  });
  console.log(`  Root: ${merkleRoot}`);

  try {
    const saveTx = saveSnapshot({ contract: airdropContract, merkleRoot: merkleRoot as string, snapshotUri: snapshotUri as string });
    await waitForReceipt(await sendTransaction({ account: deployerAccount, transaction: saveTx }));
  } catch {}

  const setTx1 = setMerkleRoot({ contract: airdropContract, token: usdc, tokenMerkleRoot: merkleRoot as `0x${string}`, resetClaimStatus: true });
  await waitForReceipt(await sendTransaction({ account: deployerAccount, transaction: setTx1 }));
  console.log("  Published");

  // Bob claims cycle 1
  const bobClaim1 = claimERC20({ contract: airdropContract, tokenAddress: usdc, recipient: ADDRESSES.bob });
  await waitForReceipt(await sendTransaction({ account: bobAccount, transaction: bobClaim1 }));
  claimed[ADDRESSES.bob] += cycle1Rewards[ADDRESSES.bob]; // track what was claimed
  // Alice doesn't claim — track her as unclaimed
  const aliceUnclaimed = cycle1Rewards[ADDRESSES.alice];

  console.log(`  Bob claimed: ${await getBalance(usdc, ADDRESSES.bob)} USDC`);
  console.log(`  Alice skipped (unclaimed: $${aliceUnclaimed})`);

  // ========== CYCLE 2 ==========
  console.log("\n--- Cycle 2: Bob earns $3.00 more, Alice earns $4.00 more ---");
  const cycle2NewRewards = { [ADDRESSES.bob]: 3.00, [ADDRESSES.alice]: 4.00 };

  // Backend computes: new rewards + any unclaimed from previous cycle
  const bobCycle2Amount = cycle2NewRewards[ADDRESSES.bob]; // Bob claimed last cycle, so just new
  const aliceCycle2Amount = aliceUnclaimed + cycle2NewRewards[ADDRESSES.alice]; // Alice's unclaimed + new

  console.log(`  Bob payout this cycle: $${bobCycle2Amount} (new only, claimed last cycle)`);
  console.log(`  Alice payout this cycle: $${aliceCycle2Amount} ($${aliceUnclaimed} unclaimed + $${cycle2NewRewards[ADDRESSES.alice]} new)`);

  const cycle2Snapshot = [
    { recipient: ADDRESSES.bob, amount: bobCycle2Amount.toString() },
    { recipient: ADDRESSES.alice, amount: aliceCycle2Amount.toString() },
  ];

  ({ merkleRoot, snapshotUri } = await generateMerkleTreeInfoERC20({
    contract: airdropContract, snapshot: cycle2Snapshot, tokenAddress: usdc,
  }));

  try {
    const saveTx = saveSnapshot({ contract: airdropContract, merkleRoot: merkleRoot as string, snapshotUri: snapshotUri as string });
    await waitForReceipt(await sendTransaction({ account: deployerAccount, transaction: saveTx }));
  } catch {}

  const setTx2 = setMerkleRoot({ contract: airdropContract, token: usdc, tokenMerkleRoot: merkleRoot as `0x${string}`, resetClaimStatus: true });
  await waitForReceipt(await sendTransaction({ account: deployerAccount, transaction: setTx2 }));
  console.log("  Published");

  // Both claim cycle 2
  const bobClaim2 = claimERC20({ contract: airdropContract, tokenAddress: usdc, recipient: ADDRESSES.bob });
  await waitForReceipt(await sendTransaction({ account: bobAccount, transaction: bobClaim2 }));

  const aliceClaim2 = claimERC20({ contract: airdropContract, tokenAddress: usdc, recipient: ADDRESSES.alice });
  await waitForReceipt(await sendTransaction({ account: aliceAccount, transaction: aliceClaim2 }));

  const bobTotal = await getBalance(usdc, ADDRESSES.bob);
  const aliceTotal = await getBalance(usdc, ADDRESSES.alice);

  console.log(`  Bob total:   ${bobTotal} USDC (expected: 8.1)`);
  console.log(`  Alice total: ${aliceTotal} USDC (expected: 9.05)`);

  // ========== RESULTS ==========
  console.log("\n=== Results ===");
  const bobOk = bobTotal === 8.1;
  const aliceOk = aliceTotal === 9.05;
  console.log(`  Bob:   ${bobTotal} USDC — ${bobOk ? "PASS" : "FAIL"}`);
  console.log(`  Alice: ${aliceTotal} USDC — ${aliceOk ? "PASS" : "FAIL"}`);
  console.log(`\n  Overall: ${bobOk && aliceOk ? "ALL PASS" : "SOME FAILED"}`);
  console.log(`\n  Note: This required the backend to track unclaimed amounts`);
  console.log(`  and carry them forward to the next cycle's snapshot.`);
  console.log(`  The 1inch contract handles this on-chain automatically.`);
}

// Need to import deployPublishedContract
import { deployPublishedContract } from "thirdweb/deploys";

main().catch(console.error);
