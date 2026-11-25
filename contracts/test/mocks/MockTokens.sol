// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice 6-decimal stand-in for tUSD8 in unit tests.
contract MockUSD is ERC20("test USD", "tUSD8") {
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Stand-in for the ML-DSA-65 verifier: a "signature" is valid iff it equals
///         keccak256("mldsa-ok", pk, m). The real verifier is exercised in GuardedAccountPQ.t.sol.
contract MockMLDSA65 {
    function verify(bytes calldata pk, bytes calldata m, bytes calldata sig, bytes calldata) external pure returns (bool) {
        return keccak256(sig) == keccak256(abi.encodePacked(keccak256(abi.encodePacked("mldsa-ok", pk, m))));
    }

    function fakeSign(bytes memory pk, bytes32 digest) external pure returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encodePacked("mldsa-ok", pk, abi.encodePacked(digest))));
    }
}
