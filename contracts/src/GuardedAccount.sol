// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseAccount} from "account-abstraction/core/BaseAccount.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/interfaces/PackedUserOperation.sol";
import {SIG_VALIDATION_FAILED, _packValidationData} from "account-abstraction/core/Helpers.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {PayeeDirectory} from "./PayeeDirectory.sol";
import {IMLDSA65} from "./interfaces/IMLDSA65.sol";

/// @title GuardedAccount
/// @notice An ERC-4337 (v0.7) account that holds a business's stablecoins and lets an AI agent pay
///         invoices through session keys, under rules the agent cannot talk its way around:
///         - Verification of Payee against the supplier's ERC-8004 identity (MATCH / CLOSE_MATCH / NO_MATCH);
///         - caps per payment, per day and in total; each invoice paid at most once;
///         - doubtful payments go to a human approval queue; three refusals suspend a session.
///         Privilege-raising changes (caps, suppliers, sessions, withdrawals, keys) need the owner's
///         ECDSA key AND an ML-DSA-65 signature verified on-chain, so a stolen ECDSA key alone
///         cannot raise the agent's limits. Privilege-lowering actions (revoke, reject) need ECDSA only.
contract GuardedAccount is BaseAccount {
    using SafeERC20 for IERC20;

    enum Outcome {
        PAID,
        QUEUED,
        REFUSED
    }

    enum Reason {
        NONE,
        ALREADY_PAID,
        SUPPLIER_NOT_ALLOWED,
        NO_MATCH,
        CLOSE_MATCH,
        OVER_PAYMENT_CAP,
        OVER_DAILY_CAP,
        OVER_BUDGET,
        NEW_PAYEE_ADDRESS
    }

    /// @dev ML-DSA-65-authorised operations (`pqExecute`).
    enum PQOp {
        SET_POLICY,
        ALLOW_SUPPLIER,
        OPEN_SESSION,
        APPROVE_PENDING,
        WITHDRAW,
        SET_OWNER,
        SET_PQ_KEY,
        ACCEPT_PAYEE
    }

    struct Policy {
        uint128 perPaymentCap;
        uint128 dailyCap;
        uint128 totalBudget;
    }

    struct Session {
        uint48 validUntil;
        uint8 strikes;
        bool active;
    }

    struct Pending {
        uint256 agentId;
        address payTo;
        uint128 amount;
        bytes32 invoiceId;
        Reason reason;
        uint8 status; // 0 none, 1 open, 2 paid, 3 rejected
    }

    uint8 public constant MAX_STRIKES = 3;

    IEntryPoint private immutable _entryPoint;
    IERC20 public immutable token;
    PayeeDirectory public immutable directory;
    IMLDSA65 public immutable pqVerifier;

    address public owner;
    bytes32 public pqKeyHash;
    uint256 public pqNonce;

    Policy public policy;
    uint128 public spentTotal;
    uint128 public spentToday;
    uint64 public day;

    mapping(uint256 agentId => bool) public allowedSupplier;
    /// @notice Supplier addresses the owner has accepted. A supplier's key can declare a new address at any
    ///         time; its first use waits for the owner (both keys), so a stolen supplier key cannot redirect
    ///         payments on its own, while the addresses already in use keep working.
    mapping(uint256 agentId => mapping(address payTo => bool)) public acceptedPayee;
    mapping(address key => Session) public sessions;
    mapping(bytes32 invoiceKey => bool) public paid;
    mapping(uint256 id => Pending) public pending;
    uint256 public nextPending;

    event InvoiceDecision(
        bytes32 indexed invoiceKey,
        uint256 indexed agentId,
        address indexed payTo,
        uint256 amount,
        PayeeDirectory.Verdict verdict,
        Outcome outcome,
        Reason reason,
        address session,
        uint256 pendingId
    );
    event SessionStrike(address indexed session, uint8 strikes, bool suspended);
    event SessionRevoked(address indexed session);
    event PendingResolved(uint256 indexed id, bool approved, bool pqAuthorised);
    event PQAuthorised(uint256 indexed nonce, PQOp op);
    event PayeeAccepted(uint256 indexed agentId, address indexed payTo, bool accepted);

    error NotOwner();
    error NotOwnerOrEntryPoint();
    error NeedsPQApproval();
    error BadPQKey();
    error BadPQSignature();
    error PendingNotOpen();
    error BudgetExceeded();
    error PendingPayeeChanged();
    error SessionUnavailable();
    error PayeeNotDeclared();

    constructor(
        IEntryPoint entryPoint_,
        IERC20 token_,
        PayeeDirectory directory_,
        IMLDSA65 pqVerifier_,
        address owner_,
        bytes32 pqKeyHash_
    ) {
        _entryPoint = entryPoint_;
        token = token_;
        directory = directory_;
        pqVerifier = pqVerifier_;
        owner = owner_;
        pqKeyHash = pqKeyHash_;
    }

    // ---------------------------------------------------------------- 4337

    function entryPoint() public view override returns (IEntryPoint) {
        return _entryPoint;
    }

    /// @dev Session keys may only call `payInvoice`, naming themselves as `session`;
    ///      the owner may only call the privilege-lowering functions through the EntryPoint.
    function _validateSignature(PackedUserOperation calldata userOp, bytes32 userOpHash)
        internal
        view
        override
        returns (uint256)
    {
        (address signer, ECDSA.RecoverError err,) =
            ECDSA.tryRecover(MessageHashUtils.toEthSignedMessageHash(userOpHash), userOp.signature);
        if (err != ECDSA.RecoverError.NoError) return SIG_VALIDATION_FAILED;
        bytes calldata cd = userOp.callData;
        if (cd.length < 4) return SIG_VALIDATION_FAILED;
        bytes4 sel = bytes4(cd[:4]);

        if (signer == owner) {
            if (sel == this.approvePending.selector || sel == this.rejectPending.selector || sel == this.revokeSession.selector) {
                return 0;
            }
            return SIG_VALIDATION_FAILED;
        }
        if (sel != this.payInvoice.selector || cd.length < 4 + 5 * 32) return SIG_VALIDATION_FAILED;
        address named = abi.decode(cd[4 + 4 * 32:4 + 5 * 32], (address));
        Session memory s = sessions[signer];
        if (named != signer || !s.active || s.strikes >= MAX_STRIKES) return SIG_VALIDATION_FAILED;
        return _packValidationData(false, s.validUntil, 0);
    }

    // ---------------------------------------------------------------- agent

    /// @notice Pay one invoice. Never reverts on a policy refusal: the refusal is recorded on-chain.
    function payInvoice(uint256 agentId, address payTo, uint256 amount, bytes32 invoiceId, address session)
        external
        returns (Outcome outcome, Reason reason)
    {
        _requireFromEntryPoint();
        Session memory current = sessions[session];
        if (!current.active || current.strikes >= MAX_STRIKES ||
            (current.validUntil != 0 && current.validUntil < block.timestamp)) revert SessionUnavailable();
        _rollDay();
        PayeeDirectory.Verdict v;
        (outcome, reason, v) = check(agentId, payTo, amount, invoiceId);
        bytes32 key = invoiceKey(agentId, invoiceId);
        uint256 pid;
        if (outcome == Outcome.PAID) {
            _pay(key, payTo, amount);
        } else if (outcome == Outcome.QUEUED) {
            pid = ++nextPending;
            pending[pid] = Pending(agentId, payTo, uint128(amount), invoiceId, reason, 1);
        } else if (reason == Reason.NO_MATCH || reason == Reason.SUPPLIER_NOT_ALLOWED || reason == Reason.OVER_PAYMENT_CAP) {
            // a session that keeps asking to pay unknown or look-unlike payees, or far above its cap,
            // is treated as compromised (prompt injection): three strikes suspend it
            _strike(session);
        }
        emit InvoiceDecision(key, agentId, payTo, amount, v, outcome, reason, session, pid);
    }

    /// @notice What `payInvoice` would do now, without doing it (for facilitators, wallets and the demo lab).
    function check(uint256 agentId, address payTo, uint256 amount, bytes32 invoiceId)
        public
        view
        returns (Outcome, Reason, PayeeDirectory.Verdict v)
    {
        (v,) = directory.verdict(agentId, payTo); // always reported, even when another rule refuses first
        if (paid[invoiceKey(agentId, invoiceId)]) return (Outcome.REFUSED, Reason.ALREADY_PAID, v);
        if (!allowedSupplier[agentId]) return (Outcome.REFUSED, Reason.SUPPLIER_NOT_ALLOWED, v);
        if (v == PayeeDirectory.Verdict.NO_MATCH) return (Outcome.REFUSED, Reason.NO_MATCH, v);
        Policy memory p = policy;
        if (amount > 2 * uint256(p.perPaymentCap)) return (Outcome.REFUSED, Reason.OVER_PAYMENT_CAP, v);
        if (spentTotal + amount > p.totalBudget) return (Outcome.REFUSED, Reason.OVER_BUDGET, v);
        uint256 today = _today() == day ? spentToday : 0;
        if (today + amount > p.dailyCap) return (Outcome.REFUSED, Reason.OVER_DAILY_CAP, v);
        if (v == PayeeDirectory.Verdict.CLOSE_MATCH) return (Outcome.QUEUED, Reason.CLOSE_MATCH, v);
        if (!acceptedPayee[agentId][payTo]) return (Outcome.QUEUED, Reason.NEW_PAYEE_ADDRESS, v);
        if (amount > p.perPaymentCap) return (Outcome.QUEUED, Reason.OVER_PAYMENT_CAP, v);
        return (Outcome.PAID, Reason.NONE, v);
    }

    function invoiceKey(uint256 agentId, bytes32 invoiceId) public pure returns (bytes32) {
        return keccak256(abi.encode(agentId, invoiceId));
    }

    // ---------------------------------------------------------------- owner, ECDSA only (lowers privileges)

    modifier onlyOwnerOrEntryPoint() {
        if (msg.sender != owner && msg.sender != address(_entryPoint)) revert NotOwnerOrEntryPoint();
        _;
    }

    function revokeSession(address key) external onlyOwnerOrEntryPoint {
        sessions[key].active = false;
        emit SessionRevoked(key);
    }

    function rejectPending(uint256 id) external onlyOwnerOrEntryPoint {
        Pending storage p = pending[id];
        if (p.status != 1) revert PendingNotOpen();
        p.status = 3;
        emit PendingResolved(id, false, false);
    }

    /// @notice Approve a payment queued for being over the per-payment cap. A CLOSE_MATCH (look-alike
    ///         address) needs the ML-DSA-65 path: a stolen ECDSA key must not be enough to pay a look-alike.
    function approvePending(uint256 id) external onlyOwnerOrEntryPoint {
        _approve(id, false);
    }

    // ---------------------------------------------------------------- owner, ECDSA + ML-DSA-65 (raises privileges)

    /// @notice Digest the owner signs with ML-DSA-65 for `op` (binds chain, account and nonce).
    function pqDigest(bytes calldata op) public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), pqNonce, keccak256(op)));
    }

    /// @param op   abi.encode(PQOp kind, bytes args)
    /// @param pk   expanded ML-DSA-65 public key (38,112 bytes) whose keccak256 is `pqKeyHash`
    /// @param sig  ML-DSA-65 signature (3,309 bytes) of `pqDigest(op)`
    function pqExecute(bytes calldata op, bytes calldata pk, bytes calldata sig) external {
        if (msg.sender != owner) revert NotOwner();
        if (keccak256(pk) != pqKeyHash) revert BadPQKey();
        bytes32 digest = pqDigest(op);
        if (!pqVerifier.verify(pk, abi.encodePacked(digest), sig, "")) revert BadPQSignature();
        uint256 n = pqNonce++;
        (PQOp kind, bytes memory args) = abi.decode(op, (PQOp, bytes));
        emit PQAuthorised(n, kind);
        if (kind == PQOp.SET_POLICY) {
            policy = abi.decode(args, (Policy));
        } else if (kind == PQOp.ALLOW_SUPPLIER) {
            (uint256 agentId, bool allowed) = abi.decode(args, (uint256, bool));
            allowedSupplier[agentId] = allowed;
            if (allowed) {
                // the addresses the supplier has declared when the owner allows it are the ones accepted
                address[] memory list = directory.payeesOf(agentId);
                for (uint256 i; i < list.length; ++i) _accept(agentId, list[i], true);
            }
        } else if (kind == PQOp.OPEN_SESSION) {
            (address key, uint48 validUntil) = abi.decode(args, (address, uint48));
            sessions[key] = Session(validUntil, 0, true);
        } else if (kind == PQOp.APPROVE_PENDING) {
            _approve(abi.decode(args, (uint256)), true);
        } else if (kind == PQOp.WITHDRAW) {
            (address to, uint256 amount) = abi.decode(args, (address, uint256));
            token.safeTransfer(to, amount);
        } else if (kind == PQOp.SET_OWNER) {
            owner = abi.decode(args, (address));
        } else if (kind == PQOp.SET_PQ_KEY) {
            pqKeyHash = abi.decode(args, (bytes32));
        } else if (kind == PQOp.ACCEPT_PAYEE) {
            (uint256 agentId, address payTo, bool accepted) = abi.decode(args, (uint256, address, bool));
            if (accepted && !directory.isDeclared(agentId, payTo)) revert PayeeNotDeclared();
            _accept(agentId, payTo, accepted);
        }
    }

    // ---------------------------------------------------------------- internals

    function _approve(uint256 id, bool pq) internal {
        Pending storage p = pending[id];
        if (p.status != 1) revert PendingNotOpen();
        if (!allowedSupplier[p.agentId]) revert PendingPayeeChanged();
        (PayeeDirectory.Verdict verdict,) = directory.verdict(p.agentId, p.payTo);
        if (verdict == PayeeDirectory.Verdict.NO_MATCH) revert PendingPayeeChanged();
        bool newAddress = !acceptedPayee[p.agentId][p.payTo];
        if (!pq && (p.reason == Reason.CLOSE_MATCH || verdict == PayeeDirectory.Verdict.CLOSE_MATCH || newAddress)) {
            revert NeedsPQApproval();
        }
        // approving a payment to a declared address the owner had not accepted yet accepts it
        if (newAddress && verdict == PayeeDirectory.Verdict.MATCH) _accept(p.agentId, p.payTo, true);
        _rollDay();
        bytes32 key = invoiceKey(p.agentId, p.invoiceId);
        if (paid[key]) revert PendingNotOpen();
        if (spentTotal + p.amount > policy.totalBudget || spentToday + p.amount > policy.dailyCap) revert BudgetExceeded();
        p.status = 2;
        _pay(key, p.payTo, p.amount);
        emit PendingResolved(id, true, pq);
    }

    function _pay(bytes32 key, address payTo, uint256 amount) internal {
        paid[key] = true;
        spentTotal += uint128(amount);
        spentToday += uint128(amount);
        token.safeTransfer(payTo, amount);
    }

    function _accept(uint256 agentId, address payTo, bool accepted) internal {
        acceptedPayee[agentId][payTo] = accepted;
        emit PayeeAccepted(agentId, payTo, accepted);
    }

    function _strike(address session) internal {
        Session storage s = sessions[session];
        if (s.strikes < type(uint8).max) s.strikes++;
        emit SessionStrike(session, s.strikes, s.strikes >= MAX_STRIKES);
    }

    function _today() internal view returns (uint64) {
        return uint64(block.timestamp / 1 days);
    }

    function _rollDay() internal {
        uint64 t = _today();
        if (t != day) {
            day = t;
            spentToday = 0;
        }
    }
}
