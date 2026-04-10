import { createThirdwebClient, getContract, sendTransaction, waitForReceipt, defineChain } from "thirdweb";
import { claimERC20 } from "thirdweb/extensions/airdrop";
import { privateKeyToAccount } from "thirdweb/wallets";
import { createPublicClient, http, parseAbi, formatUnits } from "viem";
import { polygonAmoy } from "viem/chains";
import { config } from "dotenv";
import { resolve } from "path";
import { ADDRESSES } from "../../shared/test-data";

config({ path: resolve(import.meta.dirname, "../../.env") });

const client = createThirdwebClient({ secretKey: process.env.THIRDWEB_SECRET_KEY! });
const amoy = defineChain(80002);
const bobAccount = privateKeyToAccount({ client, privateKey: process.env.BOB_PRIVATE_KEY! as `0x${string}` });

const USDC = "0x2b964c102fa57728ade8cbaf6a37150870211168" as `0x${string}`;
const AIRDROP = "0x1c41EBf5384ea7407ff1F9Af0B8130127f0cEBfc";

const airdropContract = getContract({ client, chain: amoy, address: AIRDROP });
const publicClient = createPublicClient({ chain: polygonAmoy, transport: http(process.env.RPC_URL!) });
const usdcAbi = parseAbi(["function balanceOf(address account) view returns (uint256)"]);

async function main() {
  console.log("Testing Bob claim...");

  const balBefore = await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.bob as `0x${string}`] });
  console.log(`  Balance before: ${formatUnits(balBefore, 6)} USDC`);

  const tx = claimERC20({
    contract: airdropContract,
    tokenAddress: USDC,
    recipient: ADDRESSES.bob,
  });

  const result = await sendTransaction({ account: bobAccount, transaction: tx });
  const receipt = await waitForReceipt(result);
  console.log(`  Claim tx: ${receipt.status}`);

  const balAfter = await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.bob as `0x${string}`] });
  console.log(`  Balance after: ${formatUnits(balAfter, 6)} USDC`);
}

main().catch(e => {
  console.error("Claim failed:", e.shortMessage || e.message);
});
