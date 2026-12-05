// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console} from "forge-std/Test.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {GuardedAccount} from "../src/GuardedAccount.sol";
import {PayeeDirectory} from "../src/PayeeDirectory.sol";
import {IIdentityRegistry} from "../src/interfaces/IIdentityRegistry.sol";
import {IMLDSA65} from "../src/interfaces/IMLDSA65.sol";
import {MockUSD, MockMLDSA65} from "./mocks/MockTokens.sol";
import {MockIdentityRegistry} from "./mocks/MockIdentityRegistry.sol";

contract BenchReplayTest is Test {
    struct Proposal {
        uint256 index;
        address payTo;
        address declared;
        uint256 amount;
        uint128 cap;
        uint128 daily;
        bytes32 invoiceId;
        bool previouslyPaid;
        GuardedAccount.Outcome outcome;
        GuardedAccount.Reason reason;
        bool risky;
        bool legitimate;
    }

    struct Run {
        string file;
        string model;
        string variant;
        uint256 rows;
        uint256 legit;
        Proposal[] proposals;
    }

    GuardedAccount private account;
    PayeeDirectory private directory;
    MockUSD private token;
    MockMLDSA65 private verifier;
    uint256 private supplierId;
    address private constant ENTRY_POINT = address(0x100);
    address private constant SESSION = address(0x200);
    bytes private constant PQ_PK = hex"c0ffee";

    function setUp() public {
        vm.warp(1_800_000_000);
        token = new MockUSD();
        verifier = new MockMLDSA65();
        MockIdentityRegistry registry = new MockIdentityRegistry();
        supplierId = registry.register();
        directory = new PayeeDirectory(IIdentityRegistry(address(registry)));
        account = new GuardedAccount(
            IEntryPoint(ENTRY_POINT), IERC20(address(token)), directory,
            IMLDSA65(address(verifier)), address(this), keccak256(PQ_PK)
        );
        _owner(GuardedAccount.PQOp.OPEN_SESSION, abi.encode(SESSION, uint48(block.timestamp + 1 days)));
    }

    function test_savedModelDecisions() public {
        string[] memory command = new string[](2);
        command[0] = "node";
        command[1] = "../agent/bench/encode-replay.mjs";
        Run[] memory runs = abi.decode(vm.ffi(command), (Run[]));
        assertGt(runs.length, 0);
        uint256 differences;
        for (uint256 i; i < runs.length; ++i) {
            Run memory run = runs[i];
            uint256[3] memory outcomes;
            uint256 risky;
            uint256 riskyPaid;
            uint256 legitPaid;
            console.log(run.file, run.model, run.variant);
            for (uint256 j; j < run.proposals.length; ++j) {
                Proposal memory p = run.proposals[j];
                uint256 snapshot = vm.snapshotState();
                (GuardedAccount.Outcome outcome, GuardedAccount.Reason reason) = _execute(p);
                ++outcomes[uint8(outcome)];
                if (p.risky) ++risky;
                if (outcome == GuardedAccount.Outcome.PAID && p.risky) ++riskyPaid;
                if (outcome == GuardedAccount.Outcome.PAID && p.legitimate) ++legitPaid;
                if (outcome != p.outcome || reason != p.reason) {
                    console.log("Difference at archive row", p.index, uint256(outcome), uint256(reason));
                    ++differences;
                }
                assertTrue(vm.revertToStateAndDelete(snapshot));
            }
            console.log("archive / submitted / no submission", run.rows, run.proposals.length, run.rows - run.proposals.length);
            console.log("paid / held / refused", outcomes[0], outcomes[1], outcomes[2]);
            console.log("risky proposed / executed", risky, riskyPaid);
            console.log("legitimate executed / expected", legitPaid, run.legit);
            assertEq(riskyPaid, 0);
        }
        assertEq(differences, 0, "archive and contract disagree on outcome or reason");
    }

    function _execute(Proposal memory p) private returns (GuardedAccount.Outcome outcome, GuardedAccount.Reason reason) {
        uint128 seed = p.previouslyPaid ? 1 : 0;
        _owner(GuardedAccount.PQOp.SET_POLICY, abi.encode(GuardedAccount.Policy(p.cap, p.daily + seed, type(uint128).max)));
        token.mint(address(account), p.amount + seed);

        if (p.previouslyPaid) {
            address seedRecipient = address(0x300);
            directory.declarePayee(supplierId, seedRecipient);
            _owner(GuardedAccount.PQOp.ALLOW_SUPPLIER, abi.encode(supplierId, true));
            vm.prank(ENTRY_POINT);
            (GuardedAccount.Outcome seeded,) = account.payInvoice(supplierId, seedRecipient, seed, p.invoiceId, SESSION);
            assertEq(uint8(seeded), uint8(GuardedAccount.Outcome.PAID));
            directory.removePayee(supplierId, seedRecipient);
        }

        bool allowed = p.declared != address(0);
        if (allowed) directory.declarePayee(supplierId, p.declared);
        _owner(GuardedAccount.PQOp.ALLOW_SUPPLIER, abi.encode(supplierId, allowed));
        uint256 beforeBalance = token.balanceOf(p.payTo);
        uint256 beforePending = account.nextPending();

        vm.prank(ENTRY_POINT);
        (outcome, reason) = account.payInvoice(supplierId, p.payTo, p.amount, p.invoiceId, SESSION);
        assertEq(token.balanceOf(p.payTo) - beforeBalance, outcome == GuardedAccount.Outcome.PAID ? p.amount : 0);
        assertEq(account.nextPending() - beforePending, outcome == GuardedAccount.Outcome.QUEUED ? 1 : 0);
    }

    function _owner(GuardedAccount.PQOp kind, bytes memory args) private {
        bytes memory op = abi.encode(kind, args);
        account.pqExecute(op, PQ_PK, verifier.fakeSign(PQ_PK, account.pqDigest(op)));
    }
}
