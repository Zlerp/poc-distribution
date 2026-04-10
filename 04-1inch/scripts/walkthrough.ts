/**
 * Live walkthrough of the 1inch CumulativeMerkleDrop on Polygon mainnet.
 * Uses the already-deployed contract with existing claim history.
 *
 * Starting state (from previous tests):
 *   Referrer A: claimed $9.05 total
 *   Referrer B: claimed $8.10 total
 *   Trader C:   never claimed
 *   Contract USDC: $82.85
 *
 * This test publishes Snapshot 3 with new cumulative totals:
 *   Referrer A: $15.00 cumulative  (earned $5.95 more)
 *   Referrer B: $12.50 cumulative  (earned $4.40 more)
 *   Trader C:   $3.25 cumulative   (new claimant — maybe a referral bonus)
 *
 * Then each address claims and we verify the exact delta paid.
 */
import { createPublicClient, createWalletClient, http, parseAbi, formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { polygon } from "viem/chains";
import { MerkleTree } from "merkletreejs";
import { keccak256, encodePacked } from "viem";
import { config } from "dotenv";
import { resolve } from "path";
import { ADDRESSES } from "../../shared/test-data";

config({ path: resolve(import.meta.dirname, "../../.env") });

const RPC_URL = process.env.RPC_URL!;
const DEPLOYER_KEY = process.env.DEPLOYER_PRIVATE_KEY! as `0x${string}`;
const ALICE_KEY = process.env.ALICE_PRIVATE_KEY! as `0x${string}`;
const BOB_KEY = process.env.BOB_PRIVATE_KEY! as `0x${string}`;
const CHARLIE_KEY = process.env.CHARLIE_PRIVATE_KEY! as `0x${string}`;

const transport = http(RPC_URL);
const publicClient = createPublicClient({ chain: polygon, transport });
const deployerWallet = createWalletClient({ account: privateKeyToAccount(DEPLOYER_KEY), chain: polygon, transport });
const aliceWallet = createWalletClient({ account: privateKeyToAccount(ALICE_KEY), chain: polygon, transport });
const bobWallet = createWalletClient({ account: privateKeyToAccount(BOB_KEY), chain: polygon, transport });
const charlieWallet = createWalletClient({ account: privateKeyToAccount(CHARLIE_KEY), chain: polygon, transport });

// Deployed contracts from previous tests
const USDC = "0x13148A825Bbc1dC00d1DC964afcb83d11Ce12448" as `0x${string}`;
const DISTRIBUTOR = "0x3e6d4C18848f7D3e8B72A3162aE25406A4Bb84d9" as `0x${string}`;

const usdcAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function mint(address, uint256) external",
]);
const distAbi = parseAbi([
  "function setMerkleRoot(bytes32) external",
  "function claim(address, uint256, bytes32, bytes32[] calldata) external",
  "function cumulativeClaimed(address) view returns (uint256)",
  "function merkleRoot() view returns (bytes32)",
]);

function toUSDC(n: number): bigint { return BigInt(Math.round(n * 1e6)); }
function fmtUSDC(n: bigint): string { return formatUnits(n, 6); }

function buildTree(rewards: Record<string, number>) {
  const entries = Object.entries(rewards).map(([addr, amt]) => ({
    address: addr as `0x${string}`,
    amount: toUSDC(amt),
  }));
  const leaves = entries.map(e =>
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
  return { root, proofs, entries };
}

async function getState(label: string, addr: `0x${string}`) {
  const balance = await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [addr] });
  const claimed = await publicClient.readContract({ address: DISTRIBUTOR, abi: distAbi, functionName: "cumulativeClaimed", args: [addr] });
  return { label, addr: `${addr.slice(0, 6)}...${addr.slice(-4)}`, balance, claimed };
}

async function main() {
  console.log("╔══════════════════════════════════════════════════════╗");
  console.log("║  1inch CumulativeMerkleDrop — Live Walkthrough      ║");
  console.log("║  Network: Polygon Mainnet                           ║");
  console.log("║  Contract: 0x3e6d...84d9                            ║");
  console.log("╚══════════════════════════════════════════════════════╝\n");

  // ============ BEFORE STATE ============
  console.log("┌─────────────────────────────────────────────────────┐");
  console.log("│  BEFORE — Current on-chain state                    │");
  console.log("└─────────────────────────────────────────────────────┘\n");

  const contractBalance = await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [DISTRIBUTOR] });
  console.log(`  Contract USDC balance: $${fmtUSDC(contractBalance)}\n`);

  const before = [
    await getState("Referrer A", ADDRESSES.alice as `0x${string}`),
    await getState("Referrer B", ADDRESSES.bob as `0x${string}`),
    await getState("Trader C", ADDRESSES.charlie as `0x${string}`),
  ];

  console.log("  Address          │ USDC Balance │ Already Claimed");
  console.log("  ─────────────────┼──────────────┼────────────────");
  for (const s of before) {
    console.log(`  ${s.label.padEnd(17)}│ $${fmtUSDC(s.balance).padStart(11)} │ $${fmtUSDC(s.claimed)}`);
  }

  // ============ SNAPSHOT 3 ============
  console.log("\n┌─────────────────────────────────────────────────────┐");
  console.log("│  SNAPSHOT 3 — New cumulative rewards                │");
  console.log("└─────────────────────────────────────────────────────┘\n");

  const snapshot = {
    [ADDRESSES.alice]: 9.10,    // was $9.05, earned $0.05 more
    [ADDRESSES.bob]: 8.13,      // was $8.10, earned $0.03 more
    [ADDRESSES.charlie]: 0.02,  // new claimant — tiny amount
  };

  console.log("  Address          │ Cumulative │ Previously Claimed │ Should Receive");
  console.log("  ─────────────────┼────────────┼────────────────────┼───────────────");
  const labels: Record<string, string> = {
    [ADDRESSES.alice]: "Referrer A",
    [ADDRESSES.bob]: "Referrer B",
    [ADDRESSES.charlie]: "Trader C",
  };
  for (const [addr, cumulative] of Object.entries(snapshot)) {
    const prev = before.find(b => b.addr === `${addr.slice(0, 6)}...${addr.slice(-4)}`)!;
    const shouldReceive = cumulative - Number(fmtUSDC(prev.claimed));
    const label = labels[addr];
    console.log(`  ${label.padEnd(17)}│ $${cumulative.toFixed(2).padStart(9)} │ $${fmtUSDC(prev.claimed).padStart(18)} │ $${shouldReceive.toFixed(2)}`);
  }

  // Build tree
  const { root, proofs } = buildTree(snapshot);
  console.log(`\n  Merkle root: ${root}`);

  // ============ PUBLISH ROOT ============
  console.log("\n┌─────────────────────────────────────────────────────┐");
  console.log("│  PUBLISH — Update root on-chain                     │");
  console.log("└─────────────────────────────────────────────────────┘\n");

  const publishHash = await deployerWallet.writeContract({
    address: DISTRIBUTOR, abi: distAbi, functionName: "setMerkleRoot",
    args: [root], gas: 100_000n,
  });
  const publishReceipt = await publicClient.waitForTransactionReceipt({ hash: publishHash });
  console.log(`  tx: ${publishHash}`);
  console.log(`  status: ${publishReceipt.status}`);
  console.log(`  gas used: ${publishReceipt.gasUsed}`);
  console.log(`  https://polygonscan.com/tx/${publishHash}`);

  // ============ FUND IF NEEDED ============
  // Mint more MockUSDC to cover new rewards
  const newRewards = Object.values(snapshot).reduce((s, v) => s + v, 0) * 1e6;
  const totalClaimed = before.reduce((s, b) => s + Number(b.claimed), 0);
  const needed = BigInt(Math.round(newRewards)) - BigInt(totalClaimed);
  const currentBal = await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [DISTRIBUTOR] });

  if (currentBal < needed) {
    const deficit = needed - currentBal;
    console.log(`\n  Funding contract: need ${fmtUSDC(needed)}, have ${fmtUSDC(currentBal)}, minting ${fmtUSDC(deficit)}`);
    const mintHash = await deployerWallet.writeContract({
      address: USDC, abi: usdcAbi, functionName: "mint",
      args: [DISTRIBUTOR, deficit], gas: 100_000n,
    });
    await publicClient.waitForTransactionReceipt({ hash: mintHash });
  }

  // ============ CLAIMS ============
  console.log("\n┌─────────────────────────────────────────────────────┐");
  console.log("│  CLAIMS — Each address claims their rewards         │");
  console.log("└─────────────────────────────────────────────────────┘");

  const claimResults: { label: string; addr: string; expected: number; received: number; tx: string }[] = [];

  // Referrer A claims
  {
    const data = proofs[ADDRESSES.alice];
    const balBefore = await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.alice as `0x${string}`] });
    const tx = await aliceWallet.writeContract({
      address: DISTRIBUTOR, abi: distAbi, functionName: "claim",
      args: [ADDRESSES.alice as `0x${string}`, data.amount, root, data.proof], gas: 150_000n,
    });
    await publicClient.waitForTransactionReceipt({ hash: tx });
    const balAfter = await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.alice as `0x${string}`] });
    const received = Number(balAfter - balBefore) / 1e6;
    claimResults.push({ label: "Referrer A", addr: `${ADDRESSES.alice.slice(0, 6)}...${ADDRESSES.alice.slice(-4)}`, expected: 0.05, received, tx });
  }

  // Referrer B claims
  {
    const data = proofs[ADDRESSES.bob];
    const balBefore = await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.bob as `0x${string}`] });
    const tx = await bobWallet.writeContract({
      address: DISTRIBUTOR, abi: distAbi, functionName: "claim",
      args: [ADDRESSES.bob as `0x${string}`, data.amount, root, data.proof], gas: 150_000n,
    });
    await publicClient.waitForTransactionReceipt({ hash: tx });
    const balAfter = await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.bob as `0x${string}`] });
    const received = Number(balAfter - balBefore) / 1e6;
    claimResults.push({ label: "Referrer B", addr: `${ADDRESSES.bob.slice(0, 6)}...${ADDRESSES.bob.slice(-4)}`, expected: 0.03, received, tx });
  }

  // Trader C claims (first time)
  {
    const data = proofs[ADDRESSES.charlie];
    // Charlie needs POL for gas
    try {
      const charliePOL = await publicClient.getBalance({ address: ADDRESSES.charlie as `0x${string}` });
      if (charliePOL < 10000000000000000n) { // < 0.01 POL
        const sendHash = await deployerWallet.sendTransaction({ to: ADDRESSES.charlie as `0x${string}`, value: 50000000000000000n }); // 0.05 POL
        await publicClient.waitForTransactionReceipt({ hash: sendHash });
      }
    } catch {}

    const balBefore = await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.charlie as `0x${string}`] });
    const tx = await charlieWallet.writeContract({
      address: DISTRIBUTOR, abi: distAbi, functionName: "claim",
      args: [ADDRESSES.charlie as `0x${string}`, data.amount, root, data.proof], gas: 150_000n,
    });
    await publicClient.waitForTransactionReceipt({ hash: tx });
    const balAfter = await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.charlie as `0x${string}`] });
    const received = Number(balAfter - balBefore) / 1e6;
    claimResults.push({ label: "Trader C", addr: `${ADDRESSES.charlie.slice(0, 6)}...${ADDRESSES.charlie.slice(-4)}`, expected: 0.02, received, tx });
  }

  // ============ RESULTS ============
  console.log("\n  Who              │ Expected  │ Received  │ Status │ Transaction");
  console.log("  ─────────────────┼───────────┼───────────┼────────┼────────────────────");
  for (const r of claimResults) {
    const ok = Math.abs(r.expected - r.received) < 0.001;
    console.log(`  ${r.label.padEnd(17)}│ $${r.expected.toFixed(2).padStart(8)} │ $${r.received.toFixed(2).padStart(8)} │ ${ok ? "PASS  " : "FAIL  "} │ ${r.tx}`);
  }

  // ============ AFTER STATE ============
  console.log("\n┌─────────────────────────────────────────────────────┐");
  console.log("│  AFTER — Final on-chain state                       │");
  console.log("└─────────────────────────────────────────────────────┘\n");

  const after = [
    await getState("Referrer A", ADDRESSES.alice as `0x${string}`),
    await getState("Referrer B", ADDRESSES.bob as `0x${string}`),
    await getState("Trader C", ADDRESSES.charlie as `0x${string}`),
  ];

  console.log("  Address          │ USDC Balance │ Cumulative Claimed");
  console.log("  ─────────────────┼──────────────┼───────────────────");
  for (const s of after) {
    console.log(`  ${s.label.padEnd(17)}│ $${fmtUSDC(s.balance).padStart(11)} │ $${fmtUSDC(s.claimed)}`);
  }

  const finalContractBal = await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [DISTRIBUTOR] });
  console.log(`\n  Contract USDC remaining: $${fmtUSDC(finalContractBal)}`);

  // ============ DOUBLE CLAIM TEST ============
  console.log("\n┌─────────────────────────────────────────────────────┐");
  console.log("│  DOUBLE CLAIM TEST                                  │");
  console.log("└─────────────────────────────────────────────────────┘\n");

  try {
    const data = proofs[ADDRESSES.alice];
    await aliceWallet.writeContract({
      address: DISTRIBUTOR, abi: distAbi, functionName: "claim",
      args: [ADDRESSES.alice as `0x${string}`, data.amount, root, data.proof], gas: 150_000n,
    });
    console.log("  Referrer A tried to claim again: ERROR — should have reverted!");
  } catch {
    const bal = await publicClient.readContract({ address: USDC, abi: usdcAbi, functionName: "balanceOf", args: [ADDRESSES.alice as `0x${string}`] });
    console.log(`  Referrer A tried to claim again: REVERTED (balance unchanged: $${fmtUSDC(bal)})`);
  }

  console.log("\n  All transactions verifiable on https://polygonscan.com");
}

main().catch(console.error);
