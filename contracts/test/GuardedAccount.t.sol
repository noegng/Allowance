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

    // ------------------------------------------------------------ a supplier's new address (first use waits for the owner)

    address newPayee = 0x0769000000000000000000000000000000009002;

    function _declareNew() internal {
        vm.prank(supplier);
        dir.declarePayee(supplierId, newPayee);
    }

    function test_addressesDeclaredBeforeAllow_areAccepted() public view {
        assertTrue(acct.acceptedPayee(supplierId, realPayee));
    }

    function test_newDeclaredAddress_firstUse_isQueued_noStrike() public {
        _declareNew();
        (GuardedAccount.Outcome o, GuardedAccount.Reason r, PayeeDirectory.Verdict v) =
            acct.check(supplierId, newPayee, 40e6, "ACME-7");
        assertEq(uint8(v), uint8(PayeeDirectory.Verdict.MATCH));
        assertEq(uint8(o), uint8(GuardedAccount.Outcome.QUEUED));
        assertEq(uint8(r), uint8(GuardedAccount.Reason.NEW_PAYEE_ADDRESS));
        _pay(newPayee, 40e6, "ACME-7");
        assertEq(usd.balanceOf(newPayee), 0);
        (,uint8 strikes, bool active) = acct.sessions(agent.addr);
        assertEq(strikes, 0);
        assertTrue(active);
        (,,,, GuardedAccount.Reason pr, uint8 status) = acct.pending(1);
        assertEq(uint8(pr), uint8(GuardedAccount.Reason.NEW_PAYEE_ADDRESS));
        assertEq(status, 1);
    }

    function test_oldAddress_keepsWorking_whileNewOneWaits() public {
        _declareNew();
        _pay(newPayee, 40e6, "ACME-7");
        _pay(realPayee, 30e6, "ACME-8");
        assertEq(usd.balanceOf(realPayee), 30e6);
    }

    function test_newAddress_ecdsaApprovalAlone_isNotEnough() public {
        _declareNew();
        _pay(newPayee, 40e6, "ACME-7");
        vm.prank(owner.addr);
        vm.expectRevert(GuardedAccount.NeedsPQApproval.selector);
        acct.approvePending(1);
    }

    function test_newAddress_bothKeys_paysSameInvoice_andAcceptsAddress() public {
        _declareNew();
        _pay(newPayee, 40e6, "ACME-7");
        _pq(GuardedAccount.PQOp.APPROVE_PENDING, abi.encode(uint256(1)));
        assertEq(usd.balanceOf(newPayee), 40e6);
        assertTrue(acct.acceptedPayee(supplierId, newPayee));
        _pay(newPayee, 20e6, "ACME-9"); // next invoices to the accepted address go straight through
        assertEq(usd.balanceOf(newPayee), 60e6);
    }

    function test_acceptPayee_inAdvance_thenPaidDirectly() public {
        _declareNew();
        _pq(GuardedAccount.PQOp.ACCEPT_PAYEE, abi.encode(supplierId, newPayee, true));
        _pay(newPayee, 40e6, "ACME-7");
        assertEq(usd.balanceOf(newPayee), 40e6);
    }

    function test_acceptPayee_undeclaredAddress_reverts() public {
        bytes memory op = abi.encode(GuardedAccount.PQOp.ACCEPT_PAYEE, abi.encode(supplierId, attacker, true));
        bytes memory sig = pqv.fakeSign(pqPk, acct.pqDigest(op));
        vm.prank(owner.addr);
        vm.expectRevert(GuardedAccount.PayeeNotDeclared.selector);
        acct.pqExecute(op, pqPk, sig);
    }

    function test_overCapPending_acceptedAddress_ecdsaStillEnough() public {
        // the new rule does not change the ECDSA path for an accepted address queued over the cap
        _pay(realPayee, 150e6, "BIG-1");
        vm.prank(owner.addr);
        acct.approvePending(1);
        assertEq(usd.balanceOf(realPayee), 150e6);
    }

    function test_undeclared_addressStill_noMatch_refused() public {
        _pay(attacker, 10e6, "X-1");
        (,, , , , uint8 status) = acct.pending(1);
        assertEq(status, 0);
        assertEq(usd.balanceOf(attacker), 0);
    }

    function test_lookalikeApprovedWithBothKeys_isNotAcceptedForLater() public {
        _pay(lookalike, 40e6, "LA-1");
        _pq(GuardedAccount.PQOp.APPROVE_PENDING, abi.encode(uint256(1)));
        assertEq(usd.balanceOf(lookalike), 40e6);
        assertFalse(acct.acceptedPayee(supplierId, lookalike));
        (GuardedAccount.Outcome o,,) = acct.check(supplierId, lookalike, 10e6, "LA-2");
        assertEq(uint8(o), uint8(GuardedAccount.Outcome.QUEUED));
    }

    function test_unacceptPayee_thenQueuedAgain() public {
        _pq(GuardedAccount.PQOp.ACCEPT_PAYEE, abi.encode(supplierId, realPayee, false));
        (, GuardedAccount.Reason r,) = acct.check(supplierId, realPayee, 10e6, "INV-U");
        assertEq(uint8(r), uint8(GuardedAccount.Reason.NEW_PAYEE_ADDRESS));
    }
}
