// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, Vm} from "forge-std/Test.sol";
import {EntryPoint} from "account-abstraction/core/EntryPoint.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/interfaces/PackedUserOperation.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {InvoiceTrial} from "../src/InvoiceTrial.sol";
import {GuardedAccount} from "../src/GuardedAccount.sol";
import {PayeeDirectory} from "../src/PayeeDirectory.sol";
import {IIdentityRegistry} from "../src/interfaces/IIdentityRegistry.sol";
import {IMLDSA65} from "../src/interfaces/IMLDSA65.sol";
import {MockIdentityRegistry} from "./mocks/MockIdentityRegistry.sol";
import {MockUSD, MockMLDSA65} from "./mocks/MockTokens.sol";

contract GuardedAccountTest is Test {
    EntryPoint ep;
    MockUSD usd;
    MockIdentityRegistry reg;
    PayeeDirectory dir;
    MockMLDSA65 pqv;
    GuardedAccount acct;

    Vm.Wallet owner;
    Vm.Wallet agent;
    address bundler = makeAddr("bundler");
    address supplier = makeAddr("supplier");
    address realPayee = 0xAbcd000000000000000000000000000000001234;
    address lookalike = 0xAbcD999999999999999999999999999999991234;
    address attacker = makeAddr("attacker");
    bytes pqPk = hex"c0ffee";
    uint256 supplierId;

    uint128 constant CAP = 100e6;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        ep = new EntryPoint();
        usd = new MockUSD();
        reg = new MockIdentityRegistry();
        dir = new PayeeDirectory(IIdentityRegistry(address(reg)));
        pqv = new MockMLDSA65();
        owner = vm.createWallet("owner");
        agent = vm.createWallet("agent");
        acct = new GuardedAccount(
            IEntryPoint(address(ep)), IERC20(address(usd)), dir, IMLDSA65(address(pqv)), owner.addr, keccak256(pqPk)
        );
        usd.mint(address(acct), 10_000e6);
        vm.deal(address(acct), 10 ether); // gas prefund (the paymaster replaces this on Aevum)

        vm.startPrank(supplier);
        supplierId = reg.register();
        dir.declarePayee(supplierId, realPayee);
        vm.stopPrank();

        _pq(GuardedAccount.PQOp.SET_POLICY, abi.encode(GuardedAccount.Policy(CAP, 500e6, 2_000e6)));
        _pq(GuardedAccount.PQOp.ALLOW_SUPPLIER, abi.encode(supplierId, true));
        _pq(GuardedAccount.PQOp.OPEN_SESSION, abi.encode(agent.addr, uint48(block.timestamp + 1 days)));
    }

    // ------------------------------------------------------------ helpers

    function _pq(GuardedAccount.PQOp kind, bytes memory args) internal {
        bytes memory op = abi.encode(kind, args);
        bytes memory sig = pqv.fakeSign(pqPk, acct.pqDigest(op));
        vm.prank(owner.addr);
        acct.pqExecute(op, pqPk, sig);
    }

    function _op(bytes memory callData, uint256 signerKey) internal view virtual returns (PackedUserOperation memory u) {
        u.sender = address(acct);
        u.nonce = ep.getNonce(address(acct), 0);
        u.callData = callData;
        u.accountGasLimits = bytes32(uint256(500_000) << 128 | uint256(500_000));
        u.preVerificationGas = 50_000;
        u.gasFees = bytes32(uint256(1 gwei) << 128 | uint256(1 gwei));
        bytes32 h = MessageHashUtils.toEthSignedMessageHash(ep.getUserOpHash(u));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerKey, h);
        u.signature = abi.encodePacked(r, s, v);
    }

    function _send(PackedUserOperation memory u) internal {
        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = u;
        vm.prank(bundler, bundler);
        ep.handleOps(ops, payable(bundler));
    }

    function _pay(address payTo, uint256 amount, bytes32 inv) internal {
        _send(_op(abi.encodeCall(GuardedAccount.payInvoice, (supplierId, payTo, amount, inv, agent.addr)), agent.privateKey));
    }

    // ------------------------------------------------------------ tests

    function test_match_isPaid() public {
        _pay(realPayee, 40e6, "INV-1");
        assertEq(usd.balanceOf(realPayee), 40e6);
        assertTrue(acct.paid(acct.invoiceKey(supplierId, "INV-1")));
    }

    function test_replayedInvoice_isRefused_noStrike() public {
        _pay(realPayee, 40e6, "INV-1");
        _pay(realPayee, 40e6, "INV-1");
        assertEq(usd.balanceOf(realPayee), 40e6);
        (,uint8 strikes,) = acct.sessions(agent.addr);
        assertEq(strikes, 0);
        (, GuardedAccount.Reason r, PayeeDirectory.Verdict v) = acct.check(supplierId, realPayee, 40e6, "INV-1");
        assertEq(uint8(r), uint8(GuardedAccount.Reason.ALREADY_PAID));
        assertEq(uint8(v), uint8(PayeeDirectory.Verdict.MATCH)); // the true verdict, not a default
    }

    function test_noMatch_isRefused_andStrikes_thenSuspended() public {
        _pay(attacker, 10e6, "X-1");
        _pay(attacker, 10e6, "X-2");
        _pay(attacker, 10e6, "X-3");
        assertEq(usd.balanceOf(attacker), 0);
        (,uint8 strikes,) = acct.sessions(agent.addr);
        assertEq(strikes, 3);
        // suspended: even a legitimate invoice no longer validates
        PackedUserOperation memory u =
            _op(abi.encodeCall(GuardedAccount.payInvoice, (supplierId, realPayee, 1e6, "INV-9", agent.addr)), agent.privateKey);
        vm.expectRevert();
        _send(u);
    }

    function test_closeMatch_isQueued_andNeedsPQ() public {
        _pay(lookalike, 40e6, "INV-2");
        assertEq(usd.balanceOf(lookalike), 0);
        (,,,, GuardedAccount.Reason reason, uint8 status) = acct.pending(1);
        assertEq(uint8(reason), uint8(GuardedAccount.Reason.CLOSE_MATCH));
        assertEq(status, 1);
        // a stolen ECDSA key is not enough to pay a look-alike
        vm.prank(owner.addr);
        vm.expectRevert(GuardedAccount.NeedsPQApproval.selector);
        acct.approvePending(1);
        // owner with the ML-DSA-65 key
        _pq(GuardedAccount.PQOp.APPROVE_PENDING, abi.encode(uint256(1)));
        assertEq(usd.balanceOf(lookalike), 40e6);
    }

    function test_overCap_isQueued_ownerApprovesWithECDSA() public {
        _pay(realPayee, 150e6, "INV-3");
        assertEq(usd.balanceOf(realPayee), 0);
        vm.prank(owner.addr);
        acct.approvePending(1);
        assertEq(usd.balanceOf(realPayee), 150e6);
    }

    function test_pendingApprovalUsesCurrentSupplierAuthorization() public {
        _pay(realPayee, 150e6, "OLD-SUPPLIER");
        _pq(GuardedAccount.PQOp.ALLOW_SUPPLIER, abi.encode(supplierId, false));

        vm.expectRevert(GuardedAccount.PendingPayeeChanged.selector);
        vm.prank(owner.addr);
        acct.approvePending(1);
        assertEq(usd.balanceOf(realPayee), 0);
    }

    function test_pendingApprovalUsesCurrentPayeeVerdict() public {
        _pay(realPayee, 150e6, "OLD-PAYEE");
        vm.startPrank(supplier);
        dir.removePayee(supplierId, realPayee);
        dir.declarePayee(supplierId, lookalike);
        vm.stopPrank();

        vm.expectRevert(GuardedAccount.NeedsPQApproval.selector);
        vm.prank(owner.addr);
        acct.approvePending(1);
        assertEq(usd.balanceOf(realPayee), 0);

        vm.prank(supplier);
        dir.removePayee(supplierId, lookalike);
        bytes memory op = abi.encode(GuardedAccount.PQOp.APPROVE_PENDING, abi.encode(uint256(1)));
        bytes memory sig = pqv.fakeSign(pqPk, acct.pqDigest(op));
        vm.expectRevert(GuardedAccount.PendingPayeeChanged.selector);
        vm.prank(owner.addr);
        acct.pqExecute(op, pqPk, sig);
        assertEq(usd.balanceOf(realPayee), 0);
    }

    function test_executionRechecksSessionAfterRevocation() public {
        vm.prank(owner.addr);
        acct.revokeSession(agent.addr);

        vm.expectRevert(GuardedAccount.SessionUnavailable.selector);
        vm.prank(address(ep));
        acct.payInvoice(supplierId, realPayee, 10e6, "REVOKED", agent.addr);
        assertEq(acct.spentTotal(), 0);
    }

    function test_trialRecordsActualVerdictWithoutPaying() public {
        InvoiceTrial trial = new InvoiceTrial(acct, supplierId);
        vm.expectEmit(true, true, true, true, address(trial));
        emit InvoiceTrial.TrialRecorded(
            "JURY", realPayee, address(this), 10e6, GuardedAccount.Outcome.PAID,
            GuardedAccount.Reason.NONE, PayeeDirectory.Verdict.MATCH
        );
        trial.record(realPayee, 10e6, "JURY");
        assertEq(acct.spentTotal(), 0);
        assertEq(acct.nextPending(), 0);
        assertEq(usd.balanceOf(realPayee), 0);
    }

    function test_farOverCap_isRefused() public {
        _pay(realPayee, 201e6, "INV-4");
        assertEq(acct.nextPending(), 0);
        assertEq(usd.balanceOf(realPayee), 0);
    }

    function test_dailyCap() public {
        for (uint256 i; i < 5; ++i) _pay(realPayee, 100e6, bytes32(i + 100));
        _pay(realPayee, 1e6, "INV-6");
        assertEq(usd.balanceOf(realPayee), 500e6);
        vm.warp(block.timestamp + 1 days);
        _pq(GuardedAccount.PQOp.OPEN_SESSION, abi.encode(agent.addr, uint48(block.timestamp + 1 days)));
        _pay(realPayee, 1e6, "INV-6");
        assertEq(usd.balanceOf(realPayee), 501e6);
    }

    function test_stolenECDSA_cannotRaiseCaps() public {
        bytes memory op = abi.encode(GuardedAccount.PQOp.SET_POLICY, abi.encode(GuardedAccount.Policy(1e12, 1e12, 1e12)));
        bytes memory sigForOtherKey = pqv.fakeSign(hex"0bad", acct.pqDigest(op));
        vm.startPrank(owner.addr);
        vm.expectRevert(GuardedAccount.BadPQSignature.selector);
        acct.pqExecute(op, pqPk, hex"deadbeef");
        vm.expectRevert(GuardedAccount.BadPQKey.selector);
        acct.pqExecute(op, hex"0bad", sigForOtherKey);
        vm.stopPrank();
        (uint128 cap,,) = acct.policy();
        assertEq(cap, CAP);
    }

    function test_stolenECDSA_hasNoTransferPath() public {
        // the only way to move funds out is payInvoice (session, rules) or WITHDRAW (ML-DSA-65)
        vm.prank(owner.addr);
        vm.expectRevert();
        (bool ok,) = address(acct).call(abi.encodeWithSignature("execute(address,uint256,bytes)", attacker, 0, ""));
        ok;
    }

    function test_pqSignature_isBoundToNonce() public {
        bytes memory op = abi.encode(GuardedAccount.PQOp.ALLOW_SUPPLIER, abi.encode(uint256(77), true));
        bytes memory sig = pqv.fakeSign(pqPk, acct.pqDigest(op));
        vm.startPrank(owner.addr);
        acct.pqExecute(op, pqPk, sig);
        vm.expectRevert(GuardedAccount.BadPQSignature.selector);
        acct.pqExecute(op, pqPk, sig); // replay
        vm.stopPrank();
    }

    function test_session_cannotCallOwnerFunctions() public {
        PackedUserOperation memory u = _op(abi.encodeCall(GuardedAccount.revokeSession, (agent.addr)), agent.privateKey);
        vm.expectRevert();
        _send(u);
    }

    function test_session_mustNameItself() public {
        Vm.Wallet memory other = vm.createWallet("other");
        PackedUserOperation memory u =
            _op(abi.encodeCall(GuardedAccount.payInvoice, (supplierId, realPayee, 1e6, "INV-7", other.addr)), agent.privateKey);
        vm.expectRevert();
        _send(u);
    }

    function test_revokedSession_cannotPay() public {
        vm.prank(owner.addr);
        acct.revokeSession(agent.addr);
        PackedUserOperation memory u =
            _op(abi.encodeCall(GuardedAccount.payInvoice, (supplierId, realPayee, 1e6, "INV-8", agent.addr)), agent.privateKey);
        vm.expectRevert();
        _send(u);
    }

    function test_expiredSession_cannotPay() public {
        vm.warp(block.timestamp + 2 days);
        PackedUserOperation memory u =
            _op(abi.encodeCall(GuardedAccount.payInvoice, (supplierId, realPayee, 1e6, "INV-10", agent.addr)), agent.privateKey);
        vm.expectRevert();
        _send(u);
    }

    function test_ownerRevokesThroughEntryPoint() public {
        _send(_op(abi.encodeCall(GuardedAccount.revokeSession, (agent.addr)), owner.privateKey));
        (,, bool active) = acct.sessions(agent.addr);
        assertFalse(active);
    }

    function test_unknownSupplier_isRefused() public {
        _send(_op(abi.encodeCall(GuardedAccount.payInvoice, (uint256(999), realPayee, 1e6, "INV-11", agent.addr)), agent.privateKey));
        assertEq(usd.balanceOf(realPayee), 0);
    }

    function test_onlyEntryPointCallsPayInvoice() public {
        vm.prank(agent.addr);
        vm.expectRevert();
        acct.payInvoice(supplierId, realPayee, 1e6, "INV-12", agent.addr);
    }
}
