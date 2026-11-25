// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PayeeDirectory} from "../src/PayeeDirectory.sol";
import {IIdentityRegistry} from "../src/interfaces/IIdentityRegistry.sol";
import {MockIdentityRegistry} from "./mocks/MockIdentityRegistry.sol";

contract PayeeDirectoryTest is Test {
    MockIdentityRegistry reg;
    PayeeDirectory dir;
    address supplier = makeAddr("supplier");
    address real = 0xAbcd000000000000000000000000000000001234;
    address poisoned = 0xAbcD999999999999999999999999999999991234;
    address other = 0x1111000000000000000000000000000000005678;
    uint256 id;

    function setUp() public {
        reg = new MockIdentityRegistry();
        dir = new PayeeDirectory(IIdentityRegistry(address(reg)));
        vm.prank(supplier);
        id = reg.register();
        vm.prank(supplier);
        dir.declarePayee(id, real);
    }

    function test_match() public view {
        (PayeeDirectory.Verdict v,) = dir.verdict(id, real);
        assertEq(uint8(v), uint8(PayeeDirectory.Verdict.MATCH));
    }

    function test_closeMatch_addressPoisoning() public view {
        (PayeeDirectory.Verdict v, address of_) = dir.verdict(id, poisoned);
        assertEq(uint8(v), uint8(PayeeDirectory.Verdict.CLOSE_MATCH));
        assertEq(of_, real);
    }

    function test_noMatch() public view {
        (PayeeDirectory.Verdict v,) = dir.verdict(id, other);
        assertEq(uint8(v), uint8(PayeeDirectory.Verdict.NO_MATCH));
    }

    function test_onlyIdentityOwnerDeclares() public {
        vm.expectRevert(PayeeDirectory.NotIdentityOwner.selector);
        dir.declarePayee(id, other);
    }

    function test_removedPayeeIsNoMatch() public {
        vm.prank(supplier);
        dir.removePayee(id, real);
        (PayeeDirectory.Verdict v,) = dir.verdict(id, real);
        assertEq(uint8(v), uint8(PayeeDirectory.Verdict.NO_MATCH));
    }

    function testFuzz_looksAlikeIsSymmetricAndNeverSelf(address a, address b) public view {
        assertEq(dir.looksAlike(a, b), dir.looksAlike(b, a));
        assertFalse(dir.looksAlike(a, a));
    }
}
