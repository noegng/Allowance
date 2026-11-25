// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BasePaymaster} from "account-abstraction/core/BasePaymaster.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/interfaces/PackedUserOperation.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title TUSD8Paymaster
/// @notice Pays the native gas of UserOperations and charges the account in tUSD8 instead, from a
///         prepaid credit, so an agent's account never needs native tokens. The rate is fixed by
///         the owner (testnet: no oracle). Credit is reserved at validation (paymaster storage keyed
///         by the sender: ERC-7562 associated storage) and the unused part is refunded in postOp.
contract TUSD8Paymaster is BasePaymaster {
    using SafeERC20 for IERC20;

    /// @dev gas the EntryPoint does not count for our postOp, charged on top
    uint256 public constant POSTOP_GAS = 40_000;

    IERC20 public immutable token;
    /// @notice token units charged per 1e18 wei of native gas
    uint256 public rate;
    mapping(address account => uint256) public credit;
    uint256 public collected;

    event CreditDeposited(address indexed account, address indexed from, uint256 amount);
    event GasCharged(address indexed account, uint256 charged, uint256 actualGasCost);
    event RateSet(uint256 rate);

    error InsufficientCredit(uint256 needed, uint256 available);

    constructor(IEntryPoint ep, IERC20 token_, uint256 rate_) BasePaymaster(ep) {
        token = token_;
        rate = rate_;
    }

    function setRate(uint256 rate_) external onlyOwner {
        rate = rate_;
        emit RateSet(rate_);
    }

    function depositFor(address account, uint256 amount) external {
        token.safeTransferFrom(msg.sender, address(this), amount);
        credit[account] += amount;
        emit CreditDeposited(account, msg.sender, amount);
    }

    function withdrawCollected(address to) external onlyOwner {
        uint256 c = collected;
        collected = 0;
        token.safeTransfer(to, c);
    }

    function toToken(uint256 weiAmount) public view returns (uint256) {
        return (weiAmount * rate + 1e18 - 1) / 1e18;
    }

    function _validatePaymasterUserOp(PackedUserOperation calldata userOp, bytes32, uint256 maxCost)
        internal
        override
        returns (bytes memory context, uint256 validationData)
    {
        uint256 maxCharge = toToken(maxCost);
        uint256 have = credit[userOp.sender];
        if (have < maxCharge) revert InsufficientCredit(maxCharge, have);
        credit[userOp.sender] = have - maxCharge;
        return (abi.encode(userOp.sender, maxCharge), 0);
    }

    function _postOp(PostOpMode, bytes calldata context, uint256 actualGasCost, uint256 feePerGas) internal override {
        (address account, uint256 maxCharge) = abi.decode(context, (address, uint256));
        uint256 charge = toToken(actualGasCost + POSTOP_GAS * feePerGas);
        if (charge > maxCharge) charge = maxCharge;
        credit[account] += maxCharge - charge;
        collected += charge;
        emit GasCharged(account, charge, actualGasCost);
    }
}
