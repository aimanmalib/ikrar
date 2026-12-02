// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Ikrar} from "../src/Ikrar.sol";
import {MockPqc, PqcSigner} from "./MockPqc.sol";

/// A receiver that tries to call back into Ikrar while it is being paid.
contract Reenterer {
    Ikrar internal ikrar;
    uint256 internal id;
    bytes internal sig;
    bool public tried;
    bool public succeeded;

    constructor(Ikrar ikrar_) {
        ikrar = ikrar_;
    }

    function arm(uint256 id_, bytes calldata sig_) external {
        id = id_;
        sig = sig_;
    }

    function create(address installer, address meter, uint64 deadline) external payable returns (uint256) {
        return ikrar.createJob{value: msg.value}(installer, meter, 1000, deadline, 3000, 2000);
    }

    receive() external payable {
        if (tried) return;
        tried = true;
        try ikrar.refund(id) {
            succeeded = true;
        } catch {}
    }
}

/// A receiver that refuses QOR.
contract Refuser {
    receive() external payable {
        revert("no");
    }
}

/// An installer contract that tries every state-changing entry point again while it is being paid (QCAI stage 1, finding 1).
contract ReentrantInstaller {
    Ikrar internal ikrar;
    uint256 internal id;
    bytes internal sig;
    uint256 public attempts;
    uint256 public successes;

    constructor(Ikrar ikrar_) {
        ikrar = ikrar_;
    }

    function arm(uint256 id_, bytes calldata sig_) external {
        id = id_;
        sig = sig_;
    }

    receive() external payable {
        if (attempts > 0) return;
        attempts = 1;
        try ikrar.confirmInstalled(id, sig) {
            successes++;
        } catch {}
        try ikrar.confirmCommissioned(id, sig) {
            successes++;
        } catch {}
        try ikrar.reportProduction(id, 1, uint64(block.timestamp), sig) {
            successes++;
        } catch {}
        try ikrar.refund(id) {
            successes++;
        } catch {}
        try ikrar.createJob{value: 0}(address(1), address(2), 1, uint64(block.timestamp + 1), 0, 0) {
            successes++;
        } catch {}
    }
}

contract IkrarTest is Test, PqcSigner {
    Ikrar internal ikrar;

    address internal homeowner = makeAddr("homeowner");
    address internal installer = makeAddr("installer");
    address internal meter = makeAddr("meter");
    address internal keyless = makeAddr("keyless");
    address internal unproven = makeAddr("unproven");
    address internal relayer = makeAddr("relayer");

    uint64 internal constant TARGET = 5000;
    uint256 internal constant DEPOSIT = 10 ether;

    event JobCreated(
        uint256 indexed id,
        address indexed homeowner,
        address indexed installer,
        address meter,
        uint256 deposit,
        uint64 targetWh,
        uint64 deadline,
        uint16 m1Bps,
        uint16 m2Bps
    );
    event Released(uint256 indexed id, uint256 paid);
    event Refunded(uint256 indexed id, uint256 amount);

    function setUp() public {
        ikrar = new Ikrar();
        installMock();
        register(homeowner, 1);
        register(installer, 2);
        register(meter, 3);
        pqc.setKey(unproven, true, 1, keyOf(9), false);
        vm.deal(homeowner, 100 ether);
        vm.warp(1_800_000_000);
    }

    function _deadline() internal view returns (uint64) {
        return uint64(block.timestamp + 30 days);
    }

    function _create() internal returns (uint256 id) {
        vm.prank(homeowner);
        id = ikrar.createJob{value: DEPOSIT}(installer, meter, TARGET, _deadline(), 3000, 2000);
    }

    function _install(uint256 id) internal {
        bytes memory m = ikrar.milestoneMessage(id, Ikrar.Action.Install, 0, 0);
        vm.prank(relayer);
        ikrar.confirmInstalled(id, sign(installer, m));
    }

    function _commission(uint256 id) internal {
        bytes memory m = ikrar.milestoneMessage(id, Ikrar.Action.Commission, 0, 0);
        ikrar.confirmCommissioned(id, sign(homeowner, m));
    }

    function _read(uint256 id, uint64 wh, uint64 at) internal {
        bytes memory m = ikrar.milestoneMessage(id, Ikrar.Action.Production, wh, at);
        ikrar.reportProduction(id, wh, at, sign(meter, m));
    }

    // ---------- the happy path ----------

    function test_fullJobPaysInstallerInThreeMilestones() public {
        vm.expectEmit(true, true, true, true);
        emit JobCreated(0, homeowner, installer, meter, DEPOSIT, TARGET, _deadline(), 3000, 2000);
        uint256 id = _create();
        assertEq(address(ikrar).balance, DEPOSIT);
        assertEq(ikrar.totalHeld(), DEPOSIT);

        _install(id);
        assertEq(installer.balance, 3 ether);
        _commission(id);
        assertEq(installer.balance, 5 ether);

        vm.warp(block.timestamp + 1 days);
        _read(id, 2000, uint64(block.timestamp));
        assertEq(installer.balance, 5 ether, "below target pays nothing");
        vm.warp(block.timestamp + 1 days);
        vm.expectEmit(true, false, false, true);
        emit Released(id, 5 ether);
        _read(id, TARGET, uint64(block.timestamp));

        assertEq(installer.balance, DEPOSIT);
        assertEq(address(ikrar).balance, 0);
        assertEq(ikrar.totalHeld(), 0);
        Ikrar.Job memory j = ikrar.jobOf(id);
        assertEq(uint8(j.stage), uint8(Ikrar.Stage.Released));
        assertEq(j.paid, DEPOSIT);
        assertEq(j.nonce, 4);
        assertEq(j.lastWh, TARGET);
    }

    function test_refundAfterDeadlineReturnsTheRest() public {
        uint256 id = _create();
        _install(id);
        _commission(id);
        vm.warp(uint256(ikrar.jobOf(id).deadline) + 1);
        vm.expectEmit(true, false, false, true);
        emit Refunded(id, 5 ether);
        vm.prank(relayer); // anyone may close an expired job
        ikrar.refund(id);
        assertEq(homeowner.balance, 100 ether - DEPOSIT + 5 ether);
        assertEq(installer.balance, 5 ether);
        assertEq(ikrar.totalHeld(), 0);
        assertEq(uint8(ikrar.jobOf(id).stage), uint8(Ikrar.Stage.Refunded));
    }

    function test_refundOfAnUntouchedJobReturnsAll() public {
        uint256 id = _create();
        vm.warp(uint256(ikrar.jobOf(id).deadline) + 1);
        ikrar.refund(id);
        assertEq(homeowner.balance, 100 ether);
    }

    // ---------- refusals: signatures ----------

    function test_forgedSignatureIsRefused() public {
        uint256 id = _create();
        bytes memory m = ikrar.milestoneMessage(id, Ikrar.Action.Install, 0, 0);
        bytes memory forged = sign(installer, m);
        forged[100] = forged[100] ^ 0x01;
        forged[0] = forged[0] ^ 0x01;
        vm.expectRevert(abi.encodeWithSelector(Ikrar.BadSignature.selector, installer));
        ikrar.confirmInstalled(id, forged);
    }

    function test_wrongSignerIsRefused() public {
        uint256 id = _create();
        bytes memory m = ikrar.milestoneMessage(id, Ikrar.Action.Install, 0, 0);
        vm.expectRevert(abi.encodeWithSelector(Ikrar.BadSignature.selector, installer));
        ikrar.confirmInstalled(id, sign(homeowner, m)); // the homeowner cannot sign the installer's milestone
    }

    function test_replayedSignatureIsRefused() public {
        uint256 id = _create();
        _install(id);
        _commission(id);
        bytes memory m = ikrar.milestoneMessage(id, Ikrar.Action.Production, 1000, uint64(block.timestamp));
        bytes memory sig = sign(meter, m);
        ikrar.reportProduction(id, 1000, uint64(block.timestamp), sig);
        // the same reading again: the nonce moved, so the old signature no longer matches
        vm.expectRevert(Ikrar.BadReading.selector);
        ikrar.reportProduction(id, 1000, uint64(block.timestamp), sig);
        // a higher reading with the old signature
        vm.expectRevert(abi.encodeWithSelector(Ikrar.BadSignature.selector, meter));
        ikrar.reportProduction(id, 1001, uint64(block.timestamp), sig);
    }

    function test_signatureForOneJobDoesNotWorkOnAnother() public {
        uint256 a = _create();
        uint256 b = _create();
        bytes memory sigA = sign(installer, ikrar.milestoneMessage(a, Ikrar.Action.Install, 0, 0));
        vm.expectRevert(abi.encodeWithSelector(Ikrar.BadSignature.selector, installer));
        ikrar.confirmInstalled(b, sigA);
    }

    function test_signatureForAnotherContractIsRefused() public {
        Ikrar other = new Ikrar();
        uint256 id = _create();
        vm.prank(homeowner);
        other.createJob{value: 1 ether}(installer, meter, TARGET, _deadline(), 3000, 2000);
        bytes memory sig = sign(installer, other.milestoneMessage(id, Ikrar.Action.Install, 0, 0));
        vm.expectRevert(abi.encodeWithSelector(Ikrar.BadSignature.selector, installer));
        ikrar.confirmInstalled(id, sig);
    }

    function test_signatureForAnotherChainIsRefused() public {
        uint256 id = _create();
        vm.chainId(1);
        bytes memory sig = sign(installer, ikrar.milestoneMessage(id, Ikrar.Action.Install, 0, 0));
        vm.chainId(9800);
        vm.expectRevert(abi.encodeWithSelector(Ikrar.BadSignature.selector, installer));
        ikrar.confirmInstalled(id, sig);
    }

    function test_badSignatureLengthIsRefused() public {
        uint256 id = _create();
        vm.expectRevert(abi.encodeWithSelector(Ikrar.BadSignatureLength.selector, 65));
        ikrar.confirmInstalled(id, new bytes(65));
    }

    function test_rotatedOrRemovedKeyIsReadAtSigningTime() public {
        uint256 id = _create();
        pqc.setKey(installer, false, 0, "", false);
        bytes memory m = ikrar.milestoneMessage(id, Ikrar.Action.Install, 0, 0);
        vm.expectRevert(abi.encodeWithSelector(Ikrar.NotQuantumReady.selector, installer));
        ikrar.confirmInstalled(id, sign(installer, m));
    }

    function test_precompileFailureIsRefused() public {
        uint256 id = _create();
        bytes memory sig = sign(installer, ikrar.milestoneMessage(id, Ikrar.Action.Install, 0, 0));
        vm.etch(PQC_VERIFY, hex"");
        vm.expectRevert(Ikrar.PqcUnavailable.selector);
        ikrar.confirmInstalled(id, sig);
    }

    // ---------- refusals: parties and keys ----------

    function test_createRefusesPartiesWithoutAProvenKey() public {
        uint64 d = _deadline();
        vm.startPrank(homeowner);
        vm.expectRevert(abi.encodeWithSelector(Ikrar.NotQuantumReady.selector, keyless));
        ikrar.createJob{value: 1 ether}(keyless, meter, TARGET, d, 3000, 2000);
        vm.expectRevert(abi.encodeWithSelector(Ikrar.NotQuantumReady.selector, unproven));
        ikrar.createJob{value: 1 ether}(installer, unproven, TARGET, d, 3000, 2000);
        vm.stopPrank();
        vm.deal(keyless, 1 ether);
        vm.prank(keyless);
        vm.expectRevert(abi.encodeWithSelector(Ikrar.NotQuantumReady.selector, keyless));
        ikrar.createJob{value: 1 ether}(installer, meter, TARGET, d, 3000, 2000);
    }

    function test_createRefusesLegacyAndWrongAlgorithmKeys() public {
        pqc.setKey(installer, true, 2, keyOf(2), true); // not ML-DSA-87
        assertFalse(ikrar.isQuantumReady(installer));
        pqc.setKey(installer, true, 1, new bytes(100), true); // wrong length
        assertFalse(ikrar.isQuantumReady(installer));
        vm.etch(PQC_KEY_STATUS, hex"");
        assertFalse(ikrar.isQuantumReady(homeowner), "inactive precompile");
    }

    function test_createRefusesBadArguments() public {
        uint64 d = _deadline();
        vm.startPrank(homeowner);
        vm.expectRevert(Ikrar.ZeroDeposit.selector);
        ikrar.createJob(installer, meter, TARGET, d, 3000, 2000);
        vm.expectRevert(Ikrar.BadParty.selector);
        ikrar.createJob{value: 1}(homeowner, meter, TARGET, d, 3000, 2000);
        vm.expectRevert(Ikrar.BadParty.selector);
        ikrar.createJob{value: 1}(installer, installer, TARGET, d, 3000, 2000);
        vm.expectRevert(Ikrar.BadParty.selector);
        ikrar.createJob{value: 1}(address(0), meter, TARGET, d, 3000, 2000);
        vm.expectRevert(Ikrar.BadShares.selector);
        ikrar.createJob{value: 1}(installer, meter, TARGET, d, 5000, 5000);
        vm.expectRevert(Ikrar.BadTarget.selector);
        ikrar.createJob{value: 1}(installer, meter, 0, d, 3000, 2000);
        vm.expectRevert(Ikrar.BadDeadline.selector);
        ikrar.createJob{value: 1}(installer, meter, TARGET, uint64(block.timestamp), 3000, 2000);
        vm.stopPrank();
    }

    // ---------- refusals: order, time, readings ----------

    function test_milestonesMustComeInOrder() public {
        uint256 id = _create();
        bytes memory m = ikrar.milestoneMessage(id, Ikrar.Action.Commission, 0, 0);
        vm.expectRevert(abi.encodeWithSelector(Ikrar.WrongStage.selector, id, Ikrar.Stage.Funded));
        ikrar.confirmCommissioned(id, sign(homeowner, m));
        _install(id);
        bytes memory again = ikrar.milestoneMessage(id, Ikrar.Action.Install, 0, 0);
        bytes memory sig = sign(installer, again);
        vm.expectRevert(abi.encodeWithSelector(Ikrar.WrongStage.selector, id, Ikrar.Stage.Installed));
        ikrar.confirmInstalled(id, sig);
    }

    function test_noMilestoneAfterTheDeadline() public {
        uint256 id = _create();
        _install(id);
        _commission(id);
        vm.warp(uint256(ikrar.jobOf(id).deadline) + 1);
        bytes memory m = ikrar.milestoneMessage(id, Ikrar.Action.Production, TARGET, uint64(block.timestamp - 10));
        bytes memory sig = sign(meter, m);
        vm.expectRevert(abi.encodeWithSelector(Ikrar.PastDeadline.selector, id));
        ikrar.reportProduction(id, TARGET, uint64(block.timestamp - 10), sig);
    }

    function test_noRefundBeforeTheDeadlineOrAfterRelease() public {
        uint256 id = _create();
        vm.expectRevert(abi.encodeWithSelector(Ikrar.NotPastDeadline.selector, id));
        ikrar.refund(id);
        _install(id);
        _commission(id);
        _read(id, TARGET, uint64(block.timestamp));
        vm.warp(uint256(ikrar.jobOf(id).deadline) + 1);
        vm.expectRevert(abi.encodeWithSelector(Ikrar.WrongStage.selector, id, Ikrar.Stage.Released));
        ikrar.refund(id);
    }

    function test_readingsMustGrowAndNotBeFromTheFuture() public {
        uint256 id = _create();
        _install(id);
        _commission(id);
        _read(id, 100, uint64(block.timestamp));
        vm.expectRevert(Ikrar.BadReading.selector);
        ikrar.reportProduction(id, 100, uint64(block.timestamp), new bytes(4627));
        vm.expectRevert(Ikrar.BadReading.selector);
        ikrar.reportProduction(id, 200, uint64(block.timestamp + 1), new bytes(4627));
        vm.expectRevert(Ikrar.BadReading.selector);
        ikrar.reportProduction(id, 200, uint64(block.timestamp - 1), new bytes(4627));
    }

    function test_unknownJob() public {
        vm.expectRevert(abi.encodeWithSelector(Ikrar.UnknownJob.selector, 7));
        ikrar.jobOf(7);
        vm.expectRevert(abi.encodeWithSelector(Ikrar.UnknownJob.selector, 7));
        ikrar.refund(7);
    }

    // ---------- money safety ----------

    function test_reentrantRefundDuringPaymentIsRefused() public {
        Reenterer r = new Reenterer(ikrar);
        register(address(r), 7);
        uint256 id = r.create{value: DEPOSIT}(installer, meter, _deadline());
        r.arm(id, "");
        vm.warp(uint256(ikrar.jobOf(id).deadline) + 1);
        ikrar.refund(id);
        assertTrue(r.tried());
        assertFalse(r.succeeded());
        assertEq(address(r).balance, DEPOSIT);
        assertEq(address(ikrar).balance, 0);
    }

    function test_failedTransferRevertsTheStep() public {
        Refuser bad = new Refuser();
        register(address(bad), 8);
        vm.prank(homeowner);
        uint256 id = ikrar.createJob{value: DEPOSIT}(address(bad), meter, TARGET, _deadline(), 3000, 2000);
        bytes memory sig = sign(address(bad), ikrar.milestoneMessage(id, Ikrar.Action.Install, 0, 0));
        vm.expectRevert(Ikrar.TransferFailed.selector);
        ikrar.confirmInstalled(id, sig);
        assertEq(uint8(ikrar.jobOf(id).stage), uint8(Ikrar.Stage.Funded), "nothing changed");
        // the homeowner can still get the money back after the deadline
        vm.warp(uint256(ikrar.jobOf(id).deadline) + 1);
        ikrar.refund(id);
        assertEq(homeowner.balance, 100 ether);
    }

    // ---------- fuzz ----------

    function testFuzz_paidPlusRefundedEqualsDeposit(uint96 deposit, uint16 m1, uint16 m2, uint8 stopAt, uint64 wh)
        public
    {
        deposit = uint96(bound(deposit, 1, 50 ether));
        m1 = uint16(bound(m1, 0, 9999));
        m2 = uint16(bound(m2, 0, 9999 - m1));
        stopAt = uint8(bound(stopAt, 0, 3));
        wh = uint64(bound(wh, 1, type(uint64).max));
        vm.prank(homeowner);
        uint256 id = ikrar.createJob{value: deposit}(installer, meter, wh, _deadline(), m1, m2);
        if (stopAt >= 1) _install(id);
        if (stopAt >= 2) _commission(id);
        if (stopAt >= 3) _read(id, wh, uint64(block.timestamp));
        if (stopAt < 3) {
            vm.warp(uint256(ikrar.jobOf(id).deadline) + 1);
            ikrar.refund(id);
        }
        Ikrar.Job memory j = ikrar.jobOf(id);
        assertEq(uint256(j.paid) + j.refunded, deposit);
        assertEq(installer.balance, j.paid);
        assertEq(address(ikrar).balance, 0);
        assertEq(ikrar.totalHeld(), 0);
    }

    function testFuzz_anyOtherSignatureIsRefused(bytes32 noise, uint8 signerSeed) public {
        uint256 id = _create();
        bytes memory m = ikrar.milestoneMessage(id, Ikrar.Action.Install, 0, 0);
        bytes memory sig = sign(installer, m);
        bytes32 first;
        assembly {
            first := mload(add(sig, 32))
        }
        vm.assume(noise != first);
        assembly {
            mstore(add(sig, 32), noise)
        }
        address who = signerSeed % 2 == 0 ? installer : homeowner;
        vm.expectRevert(abi.encodeWithSelector(Ikrar.BadSignature.selector, installer));
        if (who == installer) ikrar.confirmInstalled(id, sig);
        else ikrar.confirmInstalled(id, sign(homeowner, m));
    }

    function testFuzz_readingsBelowTargetNeverRelease(uint64 target, uint64 wh) public {
        target = uint64(bound(target, 2, type(uint64).max));
        wh = uint64(bound(wh, 1, target - 1));
        vm.prank(homeowner);
        uint256 id = ikrar.createJob{value: DEPOSIT}(installer, meter, target, _deadline(), 3000, 2000);
        _install(id);
        _commission(id);
        _read(id, wh, uint64(block.timestamp));
        assertEq(uint8(ikrar.jobOf(id).stage), uint8(Ikrar.Stage.Commissioned));
        assertEq(installer.balance, 5 ether);
    }

    // ---------- QCAI stage 1 regressions (docs/AUDIT.md) ----------

    /// Finding 1 (HIGH, reentrancy): a payee that calls back into every entry point while it is paid gets nothing.
    function test_qcai1_reentrantInstallerCannotReenterAnyEntryPoint() public {
        ReentrantInstaller bad = new ReentrantInstaller(ikrar);
        register(address(bad), 21);
        vm.prank(homeowner);
        uint256 id = ikrar.createJob{value: DEPOSIT}(address(bad), meter, TARGET, _deadline(), 3000, 2000);
        bytes memory sig = sign(address(bad), ikrar.milestoneMessage(id, Ikrar.Action.Install, 0, 0));
        bad.arm(id, sig);
        ikrar.confirmInstalled(id, sig);
        assertEq(bad.attempts(), 1, "the payee did try");
        assertEq(bad.successes(), 0, "every re-entry was refused");
        assertEq(address(bad).balance, 3 ether, "paid M1 once");
        assertEq(ikrar.totalHeld(), DEPOSIT - 3 ether);
        assertEq(uint8(ikrar.jobOf(id).stage), uint8(Ikrar.Stage.Installed));
    }

    /// Finding 2 (MEDIUM, overflow): the largest deposit times the largest share fits in uint256 with room to spare,
    /// and createJob refuses shares that add up to 100% or more.
    function testFuzz_qcai2_sharesNeverOverflow(uint128 deposit, uint16 m1, uint16 m2) public {
        deposit = uint128(bound(deposit, 1, type(uint128).max));
        m1 = uint16(bound(m1, 0, 9999));
        m2 = uint16(bound(m2, 0, 9999 - m1));
        vm.deal(homeowner, deposit);
        vm.prank(homeowner);
        uint256 id = ikrar.createJob{value: deposit}(installer, meter, TARGET, _deadline(), m1, m2);
        _install(id);
        _commission(id);
        _read(id, TARGET, uint64(block.timestamp));
        assertEq(installer.balance, deposit, "all of it, never more");
    }

    function test_qcai2_sharesOfOneHundredPercentOrMoreAreRefused() public {
        uint64 d = _deadline();
        vm.startPrank(homeowner);
        vm.expectRevert(Ikrar.BadShares.selector);
        ikrar.createJob{value: 1 ether}(installer, meter, TARGET, d, type(uint16).max, type(uint16).max);
        vm.expectRevert(Ikrar.BadShares.selector);
        ikrar.createJob{value: 1 ether}(installer, meter, TARGET, d, 10_000, 0);
        vm.stopPrank();
    }
}
