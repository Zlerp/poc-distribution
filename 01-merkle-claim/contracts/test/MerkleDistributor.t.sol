// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../src/MerkleDistributor.sol";
import "../src/MockUSDC.sol";

contract MerkleDistributorTest is Test {
    MockUSDC usdc;
    MerkleDistributor distributor;

    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address deployer = address(this);

    function setUp() public {
        usdc = new MockUSDC();
        distributor = new MerkleDistributor(address(usdc));
    }

    // Helper: build a 2-leaf tree and return root + proofs
    // Leaves: (alice, aliceAmount), (bob, bobAmount)
    function _buildTree(uint256 aliceAmount, uint256 bobAmount)
        internal
        view
        returns (bytes32 root, bytes32[] memory aliceProof, bytes32[] memory bobProof)
    {
        bytes32 leafAlice = keccak256(abi.encodePacked(alice, aliceAmount));
        bytes32 leafBob = keccak256(abi.encodePacked(bob, bobAmount));

        // Sort leaves for consistent tree
        bytes32 left;
        bytes32 right;
        if (uint256(leafAlice) < uint256(leafBob)) {
            left = leafAlice;
            right = leafBob;
        } else {
            left = leafBob;
            right = leafAlice;
        }

        root = keccak256(abi.encodePacked(left, right));

        aliceProof = new bytes32[](1);
        aliceProof[0] = leafBob;

        bobProof = new bytes32[](1);
        bobProof[0] = leafAlice;
    }

    function test_claim() public {
        // Alice: 5.05 USDC = 5_050_000, Bob: 5.10 USDC = 5_100_000
        uint256 aliceAmount = 5_050_000;
        uint256 bobAmount = 5_100_000;

        (bytes32 root, bytes32[] memory aliceProof, bytes32[] memory bobProof) =
            _buildTree(aliceAmount, bobAmount);

        // Fund distributor
        usdc.mint(address(distributor), 20_000_000); // 20 USDC
        distributor.updateRoot(root);

        // Bob claims
        vm.prank(bob);
        distributor.claim(bobAmount, bobProof);
        assertEq(usdc.balanceOf(bob), bobAmount);
        assertEq(distributor.claimed(bob), bobAmount);

        // Alice claims
        vm.prank(alice);
        distributor.claim(aliceAmount, aliceProof);
        assertEq(usdc.balanceOf(alice), aliceAmount);
        assertEq(distributor.claimed(alice), aliceAmount);
    }

    function test_doubleClaim_reverts() public {
        uint256 aliceAmount = 5_050_000;
        uint256 bobAmount = 5_100_000;

        (bytes32 root, bytes32[] memory aliceProof,) = _buildTree(aliceAmount, bobAmount);

        usdc.mint(address(distributor), 20_000_000);
        distributor.updateRoot(root);

        // First claim succeeds
        vm.prank(alice);
        distributor.claim(aliceAmount, aliceProof);

        // Second claim reverts
        vm.prank(alice);
        vm.expectRevert("nothing to claim");
        distributor.claim(aliceAmount, aliceProof);
    }

    function test_cumulativeUpdate() public {
        // Round 1: Alice has 2 USDC, Bob has 3 USDC
        uint256 aliceR1 = 2_000_000;
        uint256 bobR1 = 3_000_000;

        (bytes32 root1, bytes32[] memory aliceProof1, bytes32[] memory bobProof1) =
            _buildTree(aliceR1, bobR1);

        usdc.mint(address(distributor), 20_000_000);
        distributor.updateRoot(root1);

        // Bob claims round 1
        vm.prank(bob);
        distributor.claim(bobR1, bobProof1);
        assertEq(usdc.balanceOf(bob), 3_000_000);

        // Round 2: Alice now has 5.05 USDC cumulative, Bob has 5.10 cumulative
        uint256 aliceR2 = 5_050_000;
        uint256 bobR2 = 5_100_000;

        (bytes32 root2, bytes32[] memory aliceProof2, bytes32[] memory bobProof2) =
            _buildTree(aliceR2, bobR2);

        distributor.updateRoot(root2);

        // Bob claims delta (5.10 - 3.00 = 2.10)
        vm.prank(bob);
        distributor.claim(bobR2, bobProof2);
        assertEq(usdc.balanceOf(bob), 5_100_000); // total received

        // Alice claims full amount (never claimed before)
        vm.prank(alice);
        distributor.claim(aliceR2, aliceProof2);
        assertEq(usdc.balanceOf(alice), 5_050_000);
    }

    function test_invalidProof_reverts() public {
        uint256 aliceAmount = 5_050_000;
        uint256 bobAmount = 5_100_000;

        (bytes32 root,, bytes32[] memory bobProof) = _buildTree(aliceAmount, bobAmount);

        usdc.mint(address(distributor), 20_000_000);
        distributor.updateRoot(root);

        // Alice tries to use Bob's proof
        vm.prank(alice);
        vm.expectRevert("invalid proof");
        distributor.claim(aliceAmount, bobProof);
    }

    function test_onlyOwner_updateRoot() public {
        vm.prank(alice);
        vm.expectRevert("not owner");
        distributor.updateRoot(bytes32(0));
    }
}
