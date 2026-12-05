// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {GuardedAccount} from "./GuardedAccount.sol";
import {PayeeDirectory} from "./PayeeDirectory.sol";

/// @notice Records the result of GuardedAccount.check in a transaction without moving funds.
contract InvoiceTrial {
    GuardedAccount public immutable account;
    uint256 public immutable supplierId;

    event TrialRecorded(
        bytes32 indexed invoiceId,
        address indexed payTo,
        address indexed submittedBy,
        uint256 amount,
        GuardedAccount.Outcome outcome,
        GuardedAccount.Reason reason,
        PayeeDirectory.Verdict verdict
    );

    constructor(GuardedAccount account_, uint256 supplierId_) {
        account = account_;
        supplierId = supplierId_;
    }

    /// @notice Run the public demo against the configured supplier at the transaction's inclusion block.
    function record(address payTo, uint128 amount, bytes32 invoiceId) external {
        (GuardedAccount.Outcome outcome, GuardedAccount.Reason reason, PayeeDirectory.Verdict verdict) =
            account.check(supplierId, payTo, amount, invoiceId);
        emit TrialRecorded(invoiceId, payTo, msg.sender, amount, outcome, reason, verdict);
    }
}
