// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Script.sol";
import "../src/MockUSDC.sol";
import "../src/MerkleDistributor.sol";

contract Deploy is Script {
    function run() external {
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY");

        vm.startBroadcast(deployerKey);

        MockUSDC usdc = new MockUSDC();
        MerkleDistributor distributor = new MerkleDistributor(address(usdc));

        // Mint 1000 USDC to distributor for testing
        usdc.mint(address(distributor), 1000 * 1e6);

        vm.stopBroadcast();

        console.log("MockUSDC:", address(usdc));
        console.log("MerkleDistributor:", address(distributor));
    }
}
