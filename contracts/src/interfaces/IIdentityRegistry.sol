// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice The part of the ERC-8004 IdentityRegistry (ERC-721 based) we rely on.
interface IIdentityRegistry {
    function ownerOf(uint256 agentId) external view returns (address);
}
