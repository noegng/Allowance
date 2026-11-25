// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IIdentityRegistry} from "./interfaces/IIdentityRegistry.sol";

/// @title PayeeDirectory
/// @notice Verification of Payee for agent payments (EU Instant Payments Regulation 2024/886, art. 5c):
///         a supplier, identified by its ERC-8004 identity, declares the addresses it gets paid on.
///         A payer asks `verdict(agentId, payTo)` before paying and gets the three answers of the law.
/// @dev CLOSE_MATCH = an undeclared address that shares the first 2 and last 2 bytes (4 + 4 hex
///      characters, what wallets show) with a declared address of the same supplier: the
///      address-poisoning pattern. Name similarity is checked off-chain (see README).
contract PayeeDirectory {
    enum Verdict {
        NO_MATCH,
        CLOSE_MATCH,
        MATCH
    }

    IIdentityRegistry public immutable identity;

    mapping(uint256 agentId => address[]) internal _payees;
    mapping(uint256 agentId => mapping(address payTo => bool)) public isDeclared;

    event PayeeDeclared(uint256 indexed agentId, address indexed payTo);
    event PayeeRemoved(uint256 indexed agentId, address indexed payTo);

    error NotIdentityOwner();
    error AlreadyDeclared();
    error NotDeclared();

    constructor(IIdentityRegistry identity_) {
        identity = identity_;
    }

    modifier onlyIdentityOwner(uint256 agentId) {
        if (identity.ownerOf(agentId) != msg.sender) revert NotIdentityOwner();
        _;
    }

    function declarePayee(uint256 agentId, address payTo) external onlyIdentityOwner(agentId) {
        if (isDeclared[agentId][payTo]) revert AlreadyDeclared();
        isDeclared[agentId][payTo] = true;
        _payees[agentId].push(payTo);
        emit PayeeDeclared(agentId, payTo);
    }

    function removePayee(uint256 agentId, address payTo) external onlyIdentityOwner(agentId) {
        if (!isDeclared[agentId][payTo]) revert NotDeclared();
        isDeclared[agentId][payTo] = false;
        address[] storage list = _payees[agentId];
        for (uint256 i; i < list.length; ++i) {
            if (list[i] == payTo) {
                list[i] = list[list.length - 1];
                list.pop();
                break;
            }
        }
        emit PayeeRemoved(agentId, payTo);
    }

    function payeesOf(uint256 agentId) external view returns (address[] memory) {
        return _payees[agentId];
    }

    function verdict(uint256 agentId, address payTo) public view returns (Verdict v, address lookalikeOf) {
        if (isDeclared[agentId][payTo]) return (Verdict.MATCH, payTo);
        address[] storage list = _payees[agentId];
        for (uint256 i; i < list.length; ++i) {
            if (looksAlike(list[i], payTo)) return (Verdict.CLOSE_MATCH, list[i]);
        }
        return (Verdict.NO_MATCH, address(0));
    }

    /// @notice Same first 2 bytes and same last 2 bytes, different address.
    function looksAlike(address a, address b) public pure returns (bool) {
        if (a == b) return false;
        uint160 x = uint160(a);
        uint160 y = uint160(b);
        return (x >> 144) == (y >> 144) && (x & 0xffff) == (y & 0xffff);
    }
}
