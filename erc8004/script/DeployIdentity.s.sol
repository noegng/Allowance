// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IdentityRegistryUpgradeable} from "../src/IdentityRegistryUpgradeable.sol";
import {ReputationRegistryUpgradeable} from "../src/ReputationRegistryUpgradeable.sol";
import {HardhatMinimalUUPS} from "../src/HardhatMinimalUUPS.sol";
import {ERC1967Proxy} from "../src/ERC1967Proxy.sol";

/// @notice Deploys the official, unmodified ERC-8004 IdentityRegistry (and ReputationRegistry) behind
///         UUPS proxies, as the reference repo does: bootstrap implementation, then upgrade.
///         The canonical 0x8004... deployments are not on Aevum (checked 25/11/2026).
contract DeployIdentity is Script {
    function run() external returns (address identity, address reputation) {
        vm.startBroadcast();
        identity = _proxy(address(new IdentityRegistryUpgradeable()), abi.encodeCall(IdentityRegistryUpgradeable.initialize, ()), address(0));
        reputation = _proxy(
            address(new ReputationRegistryUpgradeable()),
            abi.encodeCall(ReputationRegistryUpgradeable.initialize, (identity)),
            identity
        );
        vm.stopBroadcast();
        console.log("IdentityRegistry", identity);
        console.log("ReputationRegistry", reputation);
    }

    function _proxy(address impl, bytes memory init, address identityRef) internal returns (address) {
        HardhatMinimalUUPS bootstrap = new HardhatMinimalUUPS();
        ERC1967Proxy proxy = new ERC1967Proxy(address(bootstrap), abi.encodeCall(HardhatMinimalUUPS.initialize, (identityRef)));
        HardhatMinimalUUPS(address(proxy)).upgradeToAndCall(impl, init);
        return address(proxy);
    }
}
