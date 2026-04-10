/**
 * Uses already-deployed contracts from a previous run.
 * Skips deploy steps to save gas.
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
import { computeRewards, ADDRESSES, EXPECTED_REWARDS } from "../../shared/test-data";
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

// Previously deployed contracts
const USDC_ADDRESS = "0x2b964c102fa57728ade8cbaf6a37150870211168" as `0x${string}`;
const AIRDROP_ADDRESS = "0x1c41EBf5384ea7407ff1F9Af0B8130127f0cEBfc";

const mockUsdcAbi = parseAbi([
  "function mint(address to, uint256 amount) external",
  "function balanceOf(address account) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);

async function main() {
  console.log("=== Thirdweb Airdrop PoC — Claim Flow ===\n");
  console.log(`Using existing contracts:`);
  console.log(`  MockUSDC: ${USDC_ADDRESS}`);
  console.log(`  Airdrop:  ${AIRDROP_ADDRESS}\n`);

  const balance = await publicClient.getBalance({ address: viemDeployer.address });
  console.log(`Deployer balance: ${formatUnits(balance, 18)} POL`);

  const airdropContract = getContract({
    client,
    chain: amoy,
    address: AIRDROP_ADDRESS,
  });

  // Step 1: Mint USDC to deployer and approve
  console.log("\n--- Step 1: Fund ---");
  const totalRewards = 100n * 1_000_000n;

  const mintHash = await viemWallet.writeContract({
    address: USDC_ADDRESS,
    abi: mockUsdcAbi,
    functionName: "mint",
    args: [viemDeployer.address, totalRewards],
    gas: 100_000n,
  });
  await publicClient.waitForTransactionReceipt({ hash: mintHash });

  const approveHash = await viemWallet.writeContract({
    address: USDC_ADDRESS,
    abi: mockUsdcAbi,
    functionName: "approve",
    args: [AIRDROP_ADDRESS as `0x${string}`, totalRewards],
    gas: 100_000n,
  });
  await publicClient.waitForTransactionReceipt({ hash: approveHash });
  console.log(`  Minted and approved ${formatUnits(totalRewards, 6)} USDC`);

  // Step 2: Generate Merkle tree, save snapshot, set root
  console.log("\n--- Step 2: Generate tree & set root ---");
  const rewards = computeRewards();
  // Thirdweb expects human-readable amounts — SDK applies token decimals internally
  const snapshot = Object.entries(rewards).map(([address, amount]) => ({
    recipient: address,
    amount: amount.toString(),
  }));

  for (const entry of snapshot) {
    const label = entry.recipient === ADDRESSES.alice ? "Alice" :
                  entry.recipient === ADDRESSES.bob ? "Bob" : entry.recipient;
    console.log(`  ${label}: ${entry.amount} USDC`);
  }

  const { merkleRoot, snapshotUri } = await generateMerkleTreeInfoERC20({
    contract: airdropContract,
    snapshot,
    tokenAddress: USDC_ADDRESS,
  });
  console.log(`  Merkle root: ${merkleRoot}`);

  // Save snapshot to IPFS
  const saveSnapshotTx = saveSnapshot({
    contract: airdropContract,
    merkleRoot: merkleRoot as string,
    snapshotUri: snapshotUri as string,
  });
  const saveResult = await sendTransaction({ account: deployerAccount, transaction: saveSnapshotTx });
  await waitForReceipt(saveResult);
  console.log("  Snapshot saved to IPFS");

  // Set root
  const setRootTx = setMerkleRoot({
    contract: airdropContract,
    token: USDC_ADDRESS,
    tokenMerkleRoot: merkleRoot as `0x${string}`,
    resetClaimStatus: true,
  });
  const setRootResult = await sendTransaction({ account: deployerAccount, transaction: setRootTx });
  await waitForReceipt(setRootResult);
  console.log("  Root set on-chain");

  // Step 3: Bob claims
  console.log("\n--- Step 3: Bob claims ---");
  const bobClaimTx = claimERC20({
    contract: airdropContract,
    tokenAddress: USDC_ADDRESS,
    recipient: ADDRESSES.bob,
  });
  const bobClaimResult = await sendTransaction({ account: bobAccount, transaction: bobClaimTx });
  await waitForReceipt(bobClaimResult);

  const bobBalance = await publicClient.readContract({
    address: USDC_ADDRESS,
    abi: mockUsdcAbi,
    functionName: "balanceOf",
    args: [ADDRESSES.bob as `0x${string}`],
  });
  console.log(`  Bob USDC balance: ${formatUnits(bobBalance, 6)} (expected: ${EXPECTED_REWARDS[ADDRESSES.bob]})`);

  // Step 4: Alice claims
  console.log("\n--- Step 4: Alice claims ---");
  const aliceClaimTx = claimERC20({
    contract: airdropContract,
    tokenAddress: USDC_ADDRESS,
    recipient: ADDRESSES.alice,
  });
  const aliceClaimResult = await sendTransaction({ account: aliceAccount, transaction: aliceClaimTx });
  await waitForReceipt(aliceClaimResult);

  const aliceBalance = await publicClient.readContract({
    address: USDC_ADDRESS,
    abi: mockUsdcAbi,
    functionName: "balanceOf",
    args: [ADDRESSES.alice as `0x${string}`],
  });
  console.log(`  Alice USDC balance: ${formatUnits(aliceBalance, 6)} (expected: ${EXPECTED_REWARDS[ADDRESSES.alice]})`);

  // Summary
  console.log("\n=== Results ===");
  const bobOk = Number(bobBalance) / 1e6 === EXPECTED_REWARDS[ADDRESSES.bob];
  const aliceOk = Number(aliceBalance) / 1e6 === EXPECTED_REWARDS[ADDRESSES.alice];
  console.log(`  Bob:   ${formatUnits(bobBalance, 6)} USDC — ${bobOk ? "PASS" : "FAIL"}`);
  console.log(`  Alice: ${formatUnits(aliceBalance, 6)} USDC — ${aliceOk ? "PASS" : "FAIL"}`);
  console.log(`\n  Overall: ${bobOk && aliceOk ? "ALL PASS" : "SOME FAILED"}`);
}

main().catch(console.error);
