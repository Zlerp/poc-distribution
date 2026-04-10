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
import { deployPublishedContract } from "thirdweb/deploys";
import { config } from "dotenv";
import { resolve } from "path";
import { execSync } from "child_process";
import { computeRewards, ADDRESSES, EXPECTED_REWARDS } from "../../shared/test-data";
import {
  createPublicClient as viemPublicClient,
  createWalletClient as viemWalletClient,
  http,
  parseAbi,
  formatUnits,
} from "viem";
import { privateKeyToAccount as viemPrivateKeyToAccount } from "viem/accounts";
import { polygonAmoy } from "viem/chains";

config({ path: resolve(import.meta.dirname, "../../.env") });

const CLIENT_ID = process.env.THIRDWEB_CLIENT_ID;
const SECRET_KEY = process.env.THIRDWEB_SECRET_KEY;
const RPC_URL = process.env.RPC_URL!;
const DEPLOYER_KEY = process.env.DEPLOYER_PRIVATE_KEY! as `0x${string}`;
const ALICE_KEY = process.env.ALICE_PRIVATE_KEY! as `0x${string}`;
const BOB_KEY = process.env.BOB_PRIVATE_KEY! as `0x${string}`;

if (!CLIENT_ID && !SECRET_KEY) {
  console.error("Set THIRDWEB_CLIENT_ID or THIRDWEB_SECRET_KEY in .env");
  process.exit(1);
}

const client = createThirdwebClient(
  SECRET_KEY ? { secretKey: SECRET_KEY } : { clientId: CLIENT_ID! }
);

const amoy = defineChain(80002);

const deployerAccount = privateKeyToAccount({ client, privateKey: DEPLOYER_KEY });
const aliceAccount = privateKeyToAccount({ client, privateKey: ALICE_KEY });
const bobAccount = privateKeyToAccount({ client, privateKey: BOB_KEY });

// Viem clients for direct contract calls (MockUSDC interactions)
const transport = http(RPC_URL);
const viemDeployerAccount = viemPrivateKeyToAccount(DEPLOYER_KEY);
const viemDeployerWallet = viemWalletClient({ account: viemDeployerAccount, chain: polygonAmoy, transport });
const publicClient = viemPublicClient({ chain: polygonAmoy, transport });

const mockUsdcAbi = parseAbi([
  "function mint(address to, uint256 amount) external",
  "function balanceOf(address account) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);

function forgeCreate(contract: string): string {
  const contractsDir = resolve(import.meta.dirname, "../../01-merkle-claim/contracts");
  const cmd = `cd ${contractsDir} && forge create src/${contract} --private-key ${DEPLOYER_KEY} --rpc-url ${RPC_URL} --broadcast --json`;
  return JSON.parse(execSync(cmd, { encoding: "utf-8" })).deployedTo;
}

async function main() {
  console.log("=== Thirdweb Airdrop PoC — Full Flow ===\n");

  const balance = await publicClient.getBalance({ address: viemDeployerAccount.address });
  console.log(`Deployer balance: ${formatUnits(balance, 18)} POL`);
  if (balance === 0n) {
    console.error("\nDeployer has no POL. Fund from faucet first.");
    process.exit(1);
  }

  // Step 1: Deploy MockUSDC via forge (reliable gas estimation)
  console.log("\n--- Step 1: Deploy MockUSDC ---");
  const usdcAddress = forgeCreate("MockUSDC.sol:MockUSDC") as `0x${string}`;
  console.log(`  MockUSDC deployed: ${usdcAddress}`);

  // Step 2: Deploy Airdrop contract via Thirdweb SDK
  console.log("\n--- Step 2: Deploy Thirdweb Airdrop ---");
  const airdropAddress = await deployPublishedContract({
    client,
    chain: amoy,
    account: deployerAccount,
    contractId: "Airdrop",
    contractParams: {
      _defaultAdmin: deployerAccount.address,
    },
  });
  console.log(`  Airdrop contract deployed: ${airdropAddress}`);

  const airdropContract = getContract({
    client,
    chain: amoy,
    address: airdropAddress,
  });

  // Step 3: Mint USDC to deployer and approve airdrop contract
  console.log("\n--- Step 3: Fund airdrop contract ---");
  const totalRewards = 100n * 1_000_000n; // 100 USDC

  const mintHash = await viemDeployerWallet.writeContract({
    address: usdcAddress,
    abi: mockUsdcAbi,
    functionName: "mint",
    args: [viemDeployerAccount.address, totalRewards],
    gas: 100_000n,
  });
  await publicClient.waitForTransactionReceipt({ hash: mintHash });

  const approveHash = await viemDeployerWallet.writeContract({
    address: usdcAddress,
    abi: mockUsdcAbi,
    functionName: "approve",
    args: [airdropAddress as `0x${string}`, totalRewards],
    gas: 100_000n,
  });
  await publicClient.waitForTransactionReceipt({ hash: approveHash });
  console.log(`  Minted and approved ${formatUnits(totalRewards, 6)} USDC`);

  // Step 4: Generate Merkle tree, save snapshot, set root
  console.log("\n--- Step 4: Generate Merkle tree & set root ---");
  const rewards = computeRewards();
  const snapshot = Object.entries(rewards).map(([address, amount]) => ({
    recipient: address,
    amount: Math.round(amount * 1e6).toString(),
  }));

  console.log("  Snapshot:");
  for (const entry of snapshot) {
    const label = entry.recipient === ADDRESSES.alice ? "Alice" :
                  entry.recipient === ADDRESSES.bob ? "Bob" : entry.recipient;
    console.log(`    ${label}: ${Number(entry.amount) / 1e6} USDC`);
  }

  const { merkleRoot, snapshotUri } = await generateMerkleTreeInfoERC20({
    contract: airdropContract,
    snapshot,
    tokenAddress: usdcAddress,
  });
  console.log(`  Merkle root: ${merkleRoot}`);

  // Save snapshot (uploads to IPFS so claim can find proofs)
  const saveSnapshotTx = saveSnapshot({
    contract: airdropContract,
    merkleRoot: merkleRoot as string,
    snapshotUri: snapshotUri as string,
  });
  const saveResult = await sendTransaction({ account: deployerAccount, transaction: saveSnapshotTx });
  await waitForReceipt(saveResult);
  console.log("  Snapshot saved to IPFS");

  // Set root on contract
  const setRootTx = setMerkleRoot({
    contract: airdropContract,
    token: usdcAddress,
    tokenMerkleRoot: merkleRoot as `0x${string}`,
    resetClaimStatus: false,
  });
  const setRootResult = await sendTransaction({ account: deployerAccount, transaction: setRootTx });
  await waitForReceipt(setRootResult);
  console.log("  Root set on-chain");

  // Step 5: Bob claims
  console.log("\n--- Step 5: Bob claims ---");
  const bobClaimTx = claimERC20({
    contract: airdropContract,
    tokenAddress: usdcAddress,
    recipient: ADDRESSES.bob,
  });
  const bobClaimResult = await sendTransaction({ account: bobAccount, transaction: bobClaimTx });
  await waitForReceipt(bobClaimResult);

  const bobBalance = await publicClient.readContract({
    address: usdcAddress,
    abi: mockUsdcAbi,
    functionName: "balanceOf",
    args: [ADDRESSES.bob as `0x${string}`],
  });
  console.log(`  Bob USDC balance: ${formatUnits(bobBalance, 6)} (expected: ${EXPECTED_REWARDS[ADDRESSES.bob]})`);

  // Step 6: Alice claims
  console.log("\n--- Step 6: Alice claims ---");
  const aliceClaimTx = claimERC20({
    contract: airdropContract,
    tokenAddress: usdcAddress,
    recipient: ADDRESSES.alice,
  });
  const aliceClaimResult = await sendTransaction({ account: aliceAccount, transaction: aliceClaimTx });
  await waitForReceipt(aliceClaimResult);

  const aliceBalance = await publicClient.readContract({
    address: usdcAddress,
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
