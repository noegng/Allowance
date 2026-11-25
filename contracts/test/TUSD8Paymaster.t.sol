// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {GuardedAccountTest} from "./GuardedAccount.t.sol";
import {PackedUserOperation} from "account-abstraction/interfaces/PackedUserOperation.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {GuardedAccount} from "../src/GuardedAccount.sol";
import {TUSD8Paymaster} from "../src/TUSD8Paymaster.sol";

/// @notice The agent pays an invoice; the account holds no native token at all; gas is charged in tUSD8.
contract TUSD8PaymasterTest is GuardedAccountTest {
    TUSD8Paymaster pm;

    function setUp() public override {
        super.setUp();
        vm.deal(address(acct), 0); // no native token on the account
        pm = new TUSD8Paymaster(IEntryPoint(address(ep)), IERC20(address(usd)), 1e6); // 1 tUSD8 per native token
        pm.deposit{value: 5 ether}();
        pm.addStake{value: 1 ether}(86400);
        usd.mint(address(this), 50e6);
        usd.approve(address(pm), 50e6);
        pm.depositFor(address(acct), 50e6);
    }

    /// @dev every inherited GuardedAccount test now runs with gas paid in tUSD8
    function _op(bytes memory callData, uint256 key) internal view override returns (PackedUserOperation memory u) {
        return _withPaymaster(callData, key);
    }

    function _withPaymaster(bytes memory callData, uint256 key) internal view returns (PackedUserOperation memory u) {
        u = super._op(callData, key);
        u.paymasterAndData = abi.encodePacked(address(pm), uint128(200_000), uint128(100_000));
        bytes32 h = MessageHashUtils.toEthSignedMessageHash(ep.getUserOpHash(u));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, h);
        u.signature = abi.encodePacked(r, s, v);
    }

    function test_gasPaidInTUSD8_accountHasNoNative() public {
        uint256 creditBefore = pm.credit(address(acct));
        _send(_withPaymaster(
            abi.encodeCall(GuardedAccount.payInvoice, (supplierId, realPayee, 40e6, "INV-PM", agent.addr)), agent.privateKey
        ));
        assertEq(usd.balanceOf(realPayee), 40e6);
        assertEq(address(acct).balance, 0);
        uint256 charged = creditBefore - pm.credit(address(acct));
        assertGt(charged, 0);
        assertEq(pm.collected(), charged);
        emit log_named_uint("gas charged in tUSD8 (6 dec)", charged);
    }

    function test_noCredit_isRejected() public {
        vm.prank(address(acct));
        // drain the credit by deploying a second account with none
        GuardedAccount poor = new GuardedAccount(
            IEntryPoint(address(ep)), IERC20(address(usd)), dir, acct.pqVerifier(), owner.addr, keccak256(pqPk)
        );
        PackedUserOperation memory u = _withPaymaster(abi.encodeCall(GuardedAccount.revokeSession, (agent.addr)), owner.privateKey);
        u.sender = address(poor);
        bytes32 h = MessageHashUtils.toEthSignedMessageHash(ep.getUserOpHash(u));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(owner.privateKey, h);
        u.signature = abi.encodePacked(r, s, v);
        vm.expectRevert();
        _send(u);
    }
}
