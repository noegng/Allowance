// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {EntryPoint} from "account-abstraction/core/EntryPoint.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {GuardedAccount} from "../src/GuardedAccount.sol";
import {PayeeDirectory} from "../src/PayeeDirectory.sol";
import {IIdentityRegistry} from "../src/interfaces/IIdentityRegistry.sol";
import {IMLDSA65} from "../src/interfaces/IMLDSA65.sol";
import {ZKNOX_dilithium65} from "../src/vendor/zknox/ZKNOX_dilithium65.sol";
import {MockIdentityRegistry} from "./mocks/MockIdentityRegistry.sol";
import {MockUSD} from "./mocks/MockTokens.sol";

/// @notice End to end with the real ML-DSA-65 verifier (vendored ZKNox, Aevum patch) and the
///         real signer (pq/, noble post-quantum) through vm.ffi.
contract GuardedAccountPQTest is Test {
    bytes32 constant SEED = keccak256("owner ml-dsa-65 test seed");
    GuardedAccount acct;
    bytes blob;

    function setUp() public {
        bytes memory runtime = vm.parseBytes(vm.readFile("test/vendor/f1600_170.hex"));
        bytes memory init = abi.encodePacked(hex"61", uint16(runtime.length), hex"8061000b5f395ff3", runtime);
        address helper;
        assembly {
            helper := create(0, add(init, 32), mload(init))
        }
        ZKNOX_dilithium65 verifier = new ZKNOX_dilithium65(helper);
        (blob,) = _sign(bytes32(0));
        acct = new GuardedAccount(
            IEntryPoint(address(new EntryPoint())),
            IERC20(address(new MockUSD())),
            new PayeeDirectory(IIdentityRegistry(address(new MockIdentityRegistry()))),
            IMLDSA65(address(verifier)),
            address(this),
            keccak256(blob)
        );
    }

    function _sign(bytes32 digest) internal returns (bytes memory pk, bytes memory sig) {
        string[] memory cmd = new string[](5);
        cmd[0] = "node";
        cmd[1] = "../pq/ffi.mjs";
        cmd[2] = vm.toString(SEED);
        cmd[3] = vm.toString(digest);
        (pk, sig) = abi.decode(vm.ffi(_shift(cmd)), (bytes, bytes));
    }

    function _shift(string[] memory c) internal pure returns (string[] memory o) {
        o = new string[](4);
        for (uint256 i; i < 4; ++i) o[i] = c[i];
    }

    function test_realMLDSA65_setsPolicy() public {
        bytes memory op = abi.encode(GuardedAccount.PQOp.SET_POLICY, abi.encode(GuardedAccount.Policy(100e6, 500e6, 2_000e6)));
        (, bytes memory sig) = _sign(acct.pqDigest(op));
        bytes memory pk = blob; // the test keeps the key in storage: load it before measuring
        uint256 g = gasleft();
        acct.pqExecute(op, pk, sig);
        emit log_named_uint("gas pqExecute(SET_POLICY), real ML-DSA-65", g - gasleft());
        (uint128 cap,,) = acct.policy();
        assertEq(cap, 100e6);
    }

    function test_realMLDSA65_rejectsTamperedSignature() public {
        bytes memory op = abi.encode(GuardedAccount.PQOp.SET_POLICY, abi.encode(GuardedAccount.Policy(1e12, 1e12, 1e12)));
        (, bytes memory sig) = _sign(acct.pqDigest(op));
        sig[200] = bytes1(uint8(sig[200]) ^ 1);
        vm.expectRevert(GuardedAccount.BadPQSignature.selector);
        acct.pqExecute(op, blob, sig);
    }

    function test_realMLDSA65_signatureForOtherOpIsRejected() public {
        bytes memory op = abi.encode(GuardedAccount.PQOp.SET_POLICY, abi.encode(GuardedAccount.Policy(1, 1, 1)));
        bytes memory evil = abi.encode(GuardedAccount.PQOp.SET_POLICY, abi.encode(GuardedAccount.Policy(1e12, 1e12, 1e12)));
        (, bytes memory sig) = _sign(acct.pqDigest(op));
        vm.expectRevert(GuardedAccount.BadPQSignature.selector);
        acct.pqExecute(evil, blob, sig);
    }
}
