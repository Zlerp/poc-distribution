import { createThirdwebClient, getContract, sendTransaction, waitForReceipt, defineChain } from "thirdweb";
import { claimERC20 } from "thirdweb/extensions/airdrop";
import { fetchProofsERC20, tokenMerkleRoot } from "thirdweb/extensions/airdrop";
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

async function main() {
  console.log("=== Debug Thirdweb Claim ===\n");

  // Step 1: Get the merkle root stored on contract
  const merkleRoot = await tokenMerkleRoot({
    contract: airdropContract,
    tokenAddress: USDC,
  });
  console.log("Merkle root on contract:", merkleRoot);

  // Step 2: Try to fetch proofs
  console.log("\nFetching proofs for Bob...");
  try {
    const proof = await fetchProofsERC20({
      contract: airdropContract,
      recipient: ADDRESSES.bob,
      merkleRoot,
      tokenDecimals: 6,
    });
    if (proof) {
      console.log("  Proof found:");
      console.log("  recipient:", proof.recipient);
      console.log("  quantity:", proof.quantity.toString());
      console.log("  proof:", proof.proof);
    } else {
      console.log("  Proof returned null — recipient not found in snapshot");
    }
  } catch (e: any) {
    console.error("  Proof fetch error:", e.message);
  }

  // Step 3: Try claiming with the SDK
  console.log("\nAttempting claim...");
  try {
    const tx = claimERC20({
      contract: airdropContract,
      tokenAddress: USDC,
      recipient: ADDRESSES.bob,
    });
    const result = await sendTransaction({ account: bobAccount, transaction: tx });
    const receipt = await waitForReceipt(result);
    console.log("  Claim tx:", receipt.status);

    const usdcAbi = parseAbi(["function balanceOf(address account) view returns (uint256)"]);
    const bal = await publicClient.readContract({
      address: USDC, abi: usdcAbi, functionName: "balanceOf",
      args: [ADDRESSES.bob as `0x${string}`],
    });
    console.log("  Bob USDC:", formatUnits(bal, 6));
  } catch (e: any) {
    console.error("  Claim error:", e.shortMessage || e.message);
  }
}

main().catch(console.error);
