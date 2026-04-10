import { createPublicClient, createWalletClient, http, parseAbi, formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { polygonAmoy } from "viem/chains";
import { config } from "dotenv";
import { resolve } from "path";
import { execSync } from "child_process";
import { generateTree } from "./generate-tree";
import { ADDRESSES, EXPECTED_REWARDS } from "../../shared/test-data";

config({ path: resolve(import.meta.dirname, "../../.env") });

const RPC_URL = process.env.RPC_URL!;
const DEPLOYER_KEY = process.env.DEPLOYER_PRIVATE_KEY! as `0x${string}`;
const ALICE_KEY = process.env.ALICE_PRIVATE_KEY! as `0x${string}`;
const BOB_KEY = process.env.BOB_PRIVATE_KEY! as `0x${string}`;

const deployerAccount = privateKeyToAccount(DEPLOYER_KEY);
const aliceAccount = privateKeyToAccount(ALICE_KEY);
const bobAccount = privateKeyToAccount(BOB_KEY);

const transport = http(RPC_URL);
const publicClient = createPublicClient({ chain: polygonAmoy, transport });
const deployerWallet = createWalletClient({ account: deployerAccount, chain: polygonAmoy, transport });
const aliceWallet = createWalletClient({ account: aliceAccount, chain: polygonAmoy, transport });
const bobWallet = createWalletClient({ account: bobAccount, chain: polygonAmoy, transport });

const mockUsdcAbi = parseAbi([
  "function mint(address to, uint256 amount) external",
  "function balanceOf(address account) view returns (uint256)",
]);

const distributorAbi = parseAbi([
  "function updateRoot(bytes32 _newRoot) external",
  "function claim(uint256 cumulativeAmount, bytes32[] calldata proof) external",
  "function claimed(address account) view returns (uint256)",
  "function merkleRoot() view returns (bytes32)",
  "function token() view returns (address)",
]);

async function waitForTx(hash: `0x${string}`, label: string) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`  ${label}: ${receipt.status} (gas: ${receipt.gasUsed})`);
  return receipt;
}

function forgeCreate(contract: string, constructorArgs?: string): string {
  const contractsDir = resolve(import.meta.dirname, "../contracts");
  let cmd = `cd ${contractsDir} && forge create src/${contract} --private-key ${DEPLOYER_KEY} --rpc-url ${RPC_URL} --broadcast --json`;
  if (constructorArgs) {
    cmd += ` --constructor-args ${constructorArgs}`;
  }
  const output = execSync(cmd, { encoding: "utf-8" });
  const result = JSON.parse(output);
  return result.deployedTo;
}

async function main() {
  console.log("=== Merkle Claim PoC — Full Flow ===\n");

  const balance = await publicClient.getBalance({ address: deployerAccount.address });
  console.log(`Deployer balance: ${formatUnits(balance, 18)} POL`);
  if (balance === 0n) {
    console.error("\nDeployer has no POL. Fund from faucet first.");
    process.exit(1);
  }

  // Step 1: Deploy contracts via forge create
  console.log("\n--- Step 1: Deploy contracts ---");

  const usdcAddress = forgeCreate("MockUSDC.sol:MockUSDC") as `0x${string}`;
  console.log(`  MockUSDC deployed: ${usdcAddress}`);

  const distributorAddress = forgeCreate(
    "MerkleDistributor.sol:MerkleDistributor",
    usdcAddress
  ) as `0x${string}`;
  console.log(`  MerkleDistributor deployed: ${distributorAddress}`);

  // Verify token address
  const tokenAddr = await publicClient.readContract({
    address: distributorAddress,
    abi: distributorAbi,
    functionName: "token",
  });
  console.log(`  Distributor token: ${tokenAddr} (matches: ${tokenAddr.toLowerCase() === usdcAddress.toLowerCase()})`);

  // Step 2: Mint USDC to distributor
  console.log("\n--- Step 2: Fund distributor with MockUSDC ---");
  const fundAmount = 100n * 1_000_000n; // 100 USDC
  const mintHash = await deployerWallet.writeContract({
    address: usdcAddress,
    abi: mockUsdcAbi,
    functionName: "mint",
    args: [distributorAddress, fundAmount],
  });
  await waitForTx(mintHash, "Mint 100 USDC to distributor");

  const distBalance = await publicClient.readContract({
    address: usdcAddress,
    abi: mockUsdcAbi,
    functionName: "balanceOf",
    args: [distributorAddress],
  });
  console.log(`  Distributor USDC balance: ${formatUnits(distBalance, 6)}`);

  // Step 3: Generate Merkle tree and publish root
  console.log("\n--- Step 3: Generate Merkle tree & publish root ---");
  const { root, proofs } = generateTree();
  console.log(`  Merkle root: ${root}`);
  console.log(`  Bob reward:   ${formatUnits(proofs[ADDRESSES.bob].amount, 6)} USDC`);
  console.log(`  Alice reward: ${formatUnits(proofs[ADDRESSES.alice].amount, 6)} USDC`);

  const rootHash = await deployerWallet.writeContract({
    address: distributorAddress,
    abi: distributorAbi,
    functionName: "updateRoot",
    args: [root as `0x${string}`],
  });
  await waitForTx(rootHash, "Publish Merkle root");

  // Step 4: Bob claims
  console.log("\n--- Step 4: Bob claims ---");
  const bobData = proofs[ADDRESSES.bob];
  const bobClaimHash = await bobWallet.writeContract({
    address: distributorAddress,
    abi: distributorAbi,
    functionName: "claim",
    args: [bobData.amount, bobData.proof as `0x${string}`[]],
  });
  await waitForTx(bobClaimHash, "Bob claim");

  const bobBalance = await publicClient.readContract({
    address: usdcAddress,
    abi: mockUsdcAbi,
    functionName: "balanceOf",
    args: [ADDRESSES.bob as `0x${string}`],
  });
  console.log(`  Bob USDC balance: ${formatUnits(bobBalance, 6)} (expected: ${EXPECTED_REWARDS[ADDRESSES.bob]})`);

  // Step 5: Alice claims
  console.log("\n--- Step 5: Alice claims ---");
  const aliceData = proofs[ADDRESSES.alice];
  const aliceClaimHash = await aliceWallet.writeContract({
    address: distributorAddress,
    abi: distributorAbi,
    functionName: "claim",
    args: [aliceData.amount, aliceData.proof as `0x${string}`[]],
  });
  await waitForTx(aliceClaimHash, "Alice claim");

  const aliceBalance = await publicClient.readContract({
    address: usdcAddress,
    abi: mockUsdcAbi,
    functionName: "balanceOf",
    args: [ADDRESSES.alice as `0x${string}`],
  });
  console.log(`  Alice USDC balance: ${formatUnits(aliceBalance, 6)} (expected: ${EXPECTED_REWARDS[ADDRESSES.alice]})`);

  // Step 6: Verify double-claim reverts
  console.log("\n--- Step 6: Verify double-claim prevention ---");
  try {
    await bobWallet.writeContract({
      address: distributorAddress,
      abi: distributorAbi,
      functionName: "claim",
      args: [bobData.amount, bobData.proof as `0x${string}`[]],
    });
    console.log("  ERROR: Double claim should have reverted!");
  } catch (e: any) {
    console.log("  Double claim correctly reverted");
  }

  // Summary
  console.log("\n=== Results ===");
  const bobOk = Number(bobBalance) / 1e6 === EXPECTED_REWARDS[ADDRESSES.bob];
  const aliceOk = Number(aliceBalance) / 1e6 === EXPECTED_REWARDS[ADDRESSES.alice];
  console.log(`  Bob:   ${formatUnits(bobBalance, 6)} USDC — ${bobOk ? "PASS" : "FAIL"}`);
  console.log(`  Alice: ${formatUnits(aliceBalance, 6)} USDC — ${aliceOk ? "PASS" : "FAIL"}`);
  console.log(`\n  Overall: ${bobOk && aliceOk ? "ALL PASS" : "SOME FAILED"}`);
}

main().catch(console.error);
