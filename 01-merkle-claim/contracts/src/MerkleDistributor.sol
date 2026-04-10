// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title MerkleDistributor — cumulative claim pattern
/// @notice Each Merkle root contains cumulative reward totals per account.
///         Users claim the delta between their cumulative total and what
///         they've already withdrawn. Root can be updated by the owner
///         as new rewards accumulate.
contract MerkleDistributor {
    using SafeERC20 for IERC20;

    IERC20 public immutable token;
    address public owner;
    bytes32 public merkleRoot;

    // account → total amount already claimed
    mapping(address => uint256) public claimed;

    event RootUpdated(bytes32 oldRoot, bytes32 newRoot);
    event Claimed(address indexed account, uint256 amount);

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    constructor(address _token) {
        token = IERC20(_token);
        owner = msg.sender;
    }

    /// @notice Update the Merkle root (called when new reward snapshot is computed)
    function updateRoot(bytes32 _newRoot) external onlyOwner {
        bytes32 old = merkleRoot;
        merkleRoot = _newRoot;
        emit RootUpdated(old, _newRoot);
    }

    /// @notice Claim rewards. `cumulativeAmount` is the total ever owed to the caller.
    ///         The contract sends (cumulativeAmount - alreadyClaimed).
    /// @param cumulativeAmount Total cumulative rewards for this account in the current root
    /// @param proof Merkle proof for (account, cumulativeAmount) leaf
    function claim(uint256 cumulativeAmount, bytes32[] calldata proof) external {
        // Verify the proof
        bytes32 leaf = keccak256(abi.encodePacked(msg.sender, cumulativeAmount));
        require(MerkleProof.verify(proof, merkleRoot, leaf), "invalid proof");

        // Calculate how much is owed
        uint256 alreadyClaimed = claimed[msg.sender];
        require(cumulativeAmount > alreadyClaimed, "nothing to claim");

        uint256 amount = cumulativeAmount - alreadyClaimed;
        claimed[msg.sender] = cumulativeAmount;

        token.safeTransfer(msg.sender, amount);
        emit Claimed(msg.sender, amount);
    }

    /// @notice Let owner withdraw unclaimed tokens (emergency)
    function withdraw(uint256 amount) external onlyOwner {
        token.safeTransfer(owner, amount);
    }
}
