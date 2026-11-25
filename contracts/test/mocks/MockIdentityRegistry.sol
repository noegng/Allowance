// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Minimal stand-in for the ERC-8004 IdentityRegistry in unit tests (the official
///         contracts are used for deployments).
contract MockIdentityRegistry {
    uint256 public nextId = 1;
    mapping(uint256 => address) public ownerOf;

    function register() external returns (uint256 id) {
        id = nextId++;
        ownerOf[id] = msg.sender;
    }
}
