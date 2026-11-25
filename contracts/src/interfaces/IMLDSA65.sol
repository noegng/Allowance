// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice ZKNOX_dilithium65 (vendored, Aevum patch) as seen by our contracts.
interface IMLDSA65 {
    function verify(bytes calldata pk, bytes calldata m, bytes calldata signature, bytes calldata ctx)
        external
        view
        returns (bool);
}
