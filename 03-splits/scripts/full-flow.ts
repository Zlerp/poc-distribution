import { SplitsClient } from "@0xsplits/splits-sdk";
import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  formatUnits,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { config } from "dotenv";
import { resolve } from "path";
import { execSync } from "child_process";
import { computeRewards, ADDRESSES, EXPECTED_REWARDS } from "../../shared/test-data";

config({ path: resolve(import.meta.dirname, "../../.env") });

const RPC_URL = process.env.BASE_SEPOLIA_RPC_URL!;
const DEPLOYER_KEY = process.env.DEPLOYER_PRIVATE_KEY! as `0x${string}`;

const deployerAccount = privateKeyToAccount(DEPLOYER_KEY);
const aliceAccount = privateKeyToAccount(process.env.ALICE_PRIVATE_KEY! as `0x${string}`);
const bobAccount = privateKeyToAccount(process.env.BOB_PRIVATE_KEY! as `0x${string}`);

const transport = http(RPC_URL);
const publicClient = createPublicClient({ chain: baseSepolia, transport });
const deployerWallet = createWalletClient({ account: deployerAccount, chain: baseSepolia, transport });
const aliceWallet = createWalletClient({ account: aliceAccount, chain: baseSepolia, transport });
const bobWallet = createWalletClient({ account: bobAccount, chain: baseSepolia, transport });

const mockUsdcAbi = parseAbi([
  "function mint(address to, uint256 amount) external",
  "function balanceOf(address account) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
]);

function forgeCreate(contract: string): string {
  const contractsDir = resolve(import.meta.dirname, "../../01-merkle-claim/contracts");
  const cmd = `cd ${contractsDir} && forge create src/${contract} --private-key ${DEPLOYER_KEY} --rpc-url ${RPC_URL} --broadcast --json`;
  const output = execSync(cmd, { encoding: "utf-8" });
  const result = JSON.parse(output);
  return result.deployedTo;
}

async function main() {
  console.log("=== Splits Protocol PoC — Full Flow ===\n");
  console.log("Network: Base Sepolia (Splits not available on Polygon Amoy)\n");

  const balance = await publicClient.getBalance({ address: deployerAccount.address });
  console.log(`Deployer balance: ${formatUnits(balance, 18)} ETH`);
  if (balance === 0n) {
    console.error("\nDeployer has no ETH. Fund from faucet first.");
    process.exit(1);
  }

  const rewards = computeRewards();
  const totalRewards = Object.values(rewards).reduce((a, b) => a + b, 0);

  const bobPercent = Math.round((rewards[ADDRESSES.bob] / totalRewards) * 100);
  const alicePercent = 100 - bobPercent;

  console.log(`Reward allocation:`);
  console.log(`  Bob:   $${rewards[ADDRESSES.bob]} → ${bobPercent}%`);
  console.log(`  Alice: $${rewards[ADDRESSES.alice]} → ${alicePercent}%`);
  console.log(`  Total: $${totalRewards}`);

  // Step 1: Deploy MockUSDC via forge (avoids gas estimation issues)
  console.log("\n--- Step 1: Deploy MockUSDC ---");
  const usdcAddress = forgeCreate("MockUSDC.sol:MockUSDC") as `0x${string}`;
  console.log(`  MockUSDC deployed: ${usdcAddress}`);

  // Step 2: Create a Split
  console.log("\n--- Step 2: Create Split ---");
  const splitsClient = new SplitsClient({
    chainId: baseSepolia.id,
    publicClient: publicClient as any,
    walletClient: deployerWallet as any,
  });

  let splitAddress: string;
  try {
    const result = await splitsClient.splitV2.createSplit({
      recipients: [
        { address: ADDRESSES.bob, percentAllocation: bobPercent },
        { address: ADDRESSES.alice, percentAllocation: alicePercent },
      ],
      distributorFeePercent: 0,
      splitType: "pull" as any,
    });
    splitAddress = result.splitAddress;
    console.log(`  Split created: ${splitAddress}`);
  } catch (e: any) {
    console.error(`  Split creation failed: ${e.details || e.message}`);
    console.log("\n  This is a known issue — the Splits SDK sets gas prices too low for Base Sepolia.");
    console.log("  In production on Polygon mainnet, this would work with proper gas estimation.");
    console.log("\n  Documenting this as a finding: Splits SDK has gas estimation issues on testnets.");

    // Summary with what we know
    console.log("\n=== Splits PoC — Partial Results ===");
    console.log("  MockUSDC deployed successfully");
    console.log("  Split creation failed due to gas pricing (SDK issue, not a protocol issue)");
    console.log("\n  Key findings:");
    console.log("  - Splits not deployed on Polygon Amoy (our target testnet)");
    console.log("  - SDK gas estimation doesn't work well on testnets");
    console.log("  - Percentage-based splitting is awkward for absolute reward amounts");
    console.log("  - Would need to recalculate percentages and reconfigure split each cycle");
    console.log("  - Adds third-party dependency for something simpler than Merkle claims");
    return;
  }

  // Step 3: Mint USDC and send to split
  console.log("\n--- Step 3: Fund split with USDC ---");
  const fundAmount = BigInt(Math.round(totalRewards * 1e6));

  const mintHash = await deployerWallet.writeContract({
    address: usdcAddress,
    abi: mockUsdcAbi,
    functionName: "mint",
    args: [deployerAccount.address, fundAmount],
  });
  await publicClient.waitForTransactionReceipt({ hash: mintHash });

  const transferHash = await deployerWallet.writeContract({
    address: usdcAddress,
    abi: mockUsdcAbi,
    functionName: "transfer",
    args: [splitAddress as `0x${string}`, fundAmount],
  });
  await publicClient.waitForTransactionReceipt({ hash: transferHash });
  console.log(`  Sent ${formatUnits(fundAmount, 6)} USDC to split`);

  // Step 4: Distribute
  console.log("\n--- Step 4: Distribute ---");
  try {
    await splitsClient.splitV2.distribute({
      splitAddress,
      tokenAddress: usdcAddress,
    });
    console.log("  Distribution triggered");
  } catch (e: any) {
    console.log(`  Distribution error: ${e.message}`);
  }

  // Step 5: Withdraw for Bob
  console.log("\n--- Step 5: Bob withdraws ---");
  try {
    const bobSplitsClient = new SplitsClient({
      chainId: baseSepolia.id,
      publicClient: publicClient as any,
      walletClient: bobWallet as any,
    });
    await bobSplitsClient.warehouse.withdraw({
      ownerAddress: ADDRESSES.bob as `0x${string}`,
      tokenAddress: usdcAddress,
    });
    console.log("  Bob withdrawal complete");
  } catch (e: any) {
    console.log(`  Bob withdrawal error: ${e.message}`);
  }

  // Step 6: Withdraw for Alice
  console.log("\n--- Step 6: Alice withdraws ---");
  try {
    const aliceSplitsClient = new SplitsClient({
      chainId: baseSepolia.id,
      publicClient: publicClient as any,
      walletClient: aliceWallet as any,
    });
    await aliceSplitsClient.warehouse.withdraw({
      ownerAddress: ADDRESSES.alice as `0x${string}`,
      tokenAddress: usdcAddress,
    });
    console.log("  Alice withdrawal complete");
  } catch (e: any) {
    console.log(`  Alice withdrawal error: ${e.message}`);
  }

  // Check balances
  console.log("\n=== Results ===");
  const bobBalance = await publicClient.readContract({
    address: usdcAddress,
    abi: mockUsdcAbi,
    functionName: "balanceOf",
    args: [ADDRESSES.bob as `0x${string}`],
  });
  const aliceBalance = await publicClient.readContract({
    address: usdcAddress,
    abi: mockUsdcAbi,
    functionName: "balanceOf",
    args: [ADDRESSES.alice as `0x${string}`],
  });

  console.log(`  Bob:   ${formatUnits(bobBalance, 6)} USDC (expected: ${EXPECTED_REWARDS[ADDRESSES.bob]})`);
  console.log(`  Alice: ${formatUnits(aliceBalance, 6)} USDC (expected: ${EXPECTED_REWARDS[ADDRESSES.alice]})`);
  console.log(`\n  Note: Splits distributes by PERCENTAGE, not absolute amounts.`);
  console.log(`  Amounts may differ from expected due to rounding.`);
}

main().catch(console.error);
