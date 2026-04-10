import { MerkleTree } from "merkletreejs";
import { keccak256, encodePacked } from "viem";
import { computeRewards, ADDRESSES } from "../../shared/test-data";

// Convert USDC dollar amount to 6-decimal uint256
function toUSDC(amount: number): bigint {
  return BigInt(Math.round(amount * 1e6));
}

export function generateTree() {
  const rewards = computeRewards();

  // Build leaves: keccak256(abi.encodePacked(address, cumulativeAmount))
  const entries = Object.entries(rewards).map(([address, amount]) => ({
    address: address as `0x${string}`,
    amount: toUSDC(amount),
  }));

  const leaves = entries.map((e) =>
    keccak256(encodePacked(["address", "uint256"], [e.address, e.amount]))
  );

  const tree = new MerkleTree(leaves, keccak256 as any, { sort: true });
  const root = tree.getHexRoot();

  // Generate proofs for each claimant
  const proofs: Record<string, { amount: bigint; proof: string[] }> = {};
  for (let i = 0; i < entries.length; i++) {
    const proof = tree.getHexProof(leaves[i]);
    proofs[entries[i].address] = {
      amount: entries[i].amount,
      proof,
    };
  }

  return { root, proofs, tree };
}

// Run standalone
if (import.meta.url === `file://${process.argv[1]}`) {
  const { root, proofs } = generateTree();
  console.log("Merkle Root:", root);
  console.log("\nProofs:");
  for (const [addr, data] of Object.entries(proofs)) {
    const label =
      addr === ADDRESSES.alice ? "Alice" :
      addr === ADDRESSES.bob ? "Bob" : addr;
    console.log(`  ${label}: ${Number(data.amount) / 1e6} USDC`);
    console.log(`    proof: ${JSON.stringify(data.proof)}`);
  }
}
