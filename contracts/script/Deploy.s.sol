// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ZKNOX_dilithium65} from "../src/vendor/zknox/ZKNOX_dilithium65.sol";
import {PayeeDirectory} from "../src/PayeeDirectory.sol";
import {GuardedAccount} from "../src/GuardedAccount.sol";
import {TUSD8Paymaster} from "../src/TUSD8Paymaster.sol";
import {IIdentityRegistry} from "../src/interfaces/IIdentityRegistry.sol";
import {IMLDSA65} from "../src/interfaces/IMLDSA65.sol";

/// @notice Deploys the stack on Aevum testnet (chain 44005).
/// Env: IDENTITY (our ERC-8004 IdentityRegistry), OWNER, PQ_KEY_HASH,
///      optional: TUSD8, ENTRYPOINT, RATE (tUSD8 units per native token),
///      VERIFIER, DIRECTORY, PAYMASTER (reuse deployed ones, e.g. to redeploy only the account).
contract Deploy is Script {
    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    address constant EP_V07 = 0x0000000071727De22E5E9d8BAf0edAc6f37da032;

    function run() external {
        IERC20 token = IERC20(vm.envOr("TUSD8", TUSD8));
        IEntryPoint ep = IEntryPoint(vm.envOr("ENTRYPOINT", EP_V07));
        address verifier = vm.envOr("VERIFIER", address(0));
        vm.startBroadcast();
        if (verifier == address(0)) {
            bytes memory runtime = vm.parseBytes(vm.readFile("test/vendor/f1600_170.hex"));
            bytes memory init = abi.encodePacked(hex"61", uint16(runtime.length), hex"8061000b5f395ff3", runtime);
            address helper;
            assembly {
                helper := create(0, add(init, 32), mload(init))
            }
            require(helper != address(0), "helper");
            verifier = address(new ZKNOX_dilithium65(helper));
            console.log("F1600Helper", helper);
        }
        address dirAddr = vm.envOr("DIRECTORY", address(0));
        address pmAddr = vm.envOr("PAYMASTER", address(0));
        PayeeDirectory dir = dirAddr != address(0) ? PayeeDirectory(dirAddr) : new PayeeDirectory(IIdentityRegistry(vm.envAddress("IDENTITY")));
        TUSD8Paymaster pm = pmAddr != address(0) ? TUSD8Paymaster(pmAddr) : new TUSD8Paymaster(ep, token, vm.envOr("RATE", uint256(1e6)));
        GuardedAccount acct =
            new GuardedAccount(ep, token, dir, IMLDSA65(verifier), vm.envAddress("OWNER"), vm.envBytes32("PQ_KEY_HASH"));
        vm.stopBroadcast();
        console.log("MLDSA65Verifier", verifier);
        console.log("PayeeDirectory", address(dir));
        console.log("TUSD8Paymaster", address(pm));
        console.log("GuardedAccount", address(acct));
    }
}
