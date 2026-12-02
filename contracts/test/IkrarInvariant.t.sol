// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Ikrar} from "../src/Ikrar.sol";
import {PqcSigner} from "./MockPqc.sol";

/// Drives Ikrar through random jobs, milestones, readings, refunds, forged signatures and time jumps, and keeps a
/// ghost ledger of every QOR that went in and out.
contract Handler is Test, PqcSigner {
    Ikrar internal ikrar;
    address internal homeowner = makeAddr("h.homeowner");
    address internal installer = makeAddr("h.installer");
    address internal meter = makeAddr("h.meter");

    uint256 public deposited;
    uint256 public paidOut;
    uint256 public refundedOut;
    /// Highest number of payments seen for one job: at most three (M1, M2, M3) or the refund after them.
    mapping(uint256 => uint256) public payments;
    uint256 public forgedAccepted;

    constructor(Ikrar ikrar_) {
        ikrar = ikrar_;
        register(homeowner, 11);
        register(installer, 12);
        register(meter, 13);
    }

    function _id(uint256 seed) internal view returns (uint256) {
        uint256 n = ikrar.jobCount();
        return n == 0 ? 0 : seed % n;
    }

    function create(uint96 deposit, uint16 m1, uint16 m2, uint64 target) external {
        deposit = uint96(bound(deposit, 1, 20 ether));
        m1 = uint16(bound(m1, 0, 9_999));
        m2 = uint16(bound(m2, 0, 9_999 - m1));
        target = uint64(bound(target, 1, 1e9));
        vm.deal(homeowner, deposit);
        vm.prank(homeowner);
        ikrar.createJob{value: deposit}(installer, meter, target, uint64(block.timestamp + 3 days), m1, m2);
        deposited += deposit;
    }

    function install(uint256 seed) external {
        if (ikrar.jobCount() == 0) return;
        uint256 id = _id(seed);
        uint256 before = installer.balance;
        try ikrar.confirmInstalled(id, sign(installer, ikrar.milestoneMessage(id, Ikrar.Action.Install, 0, 0))) {
            paidOut += installer.balance - before;
            payments[id]++;
        } catch {}
    }

    function commission(uint256 seed) external {
        if (ikrar.jobCount() == 0) return;
        uint256 id = _id(seed);
        uint256 before = installer.balance;
        try ikrar.confirmCommissioned(id, sign(homeowner, ikrar.milestoneMessage(id, Ikrar.Action.Commission, 0, 0))) {
            paidOut += installer.balance - before;
            payments[id]++;
        } catch {}
    }

    function read(uint256 seed, uint64 wh) external {
        if (ikrar.jobCount() == 0) return;
        uint256 id = _id(seed);
        wh = uint64(bound(wh, 1, 2e9));
        uint64 at = uint64(block.timestamp);
        uint256 before = installer.balance;
        try ikrar.reportProduction(
            id, wh, at, sign(meter, ikrar.milestoneMessage(id, Ikrar.Action.Production, wh, at))
        ) {
            if (installer.balance > before) {
                paidOut += installer.balance - before;
                payments[id]++;
            }
        } catch {}
    }

    function forged(uint256 seed, uint8 which) external {
        if (ikrar.jobCount() == 0) return;
        uint256 id = _id(seed);
        bytes memory bad = sign(meter, ikrar.milestoneMessage(id, Ikrar.Action.Install, 0, 0)); // wrong signer
        if (which % 2 == 0) {
            try ikrar.confirmInstalled(id, bad) {
                forgedAccepted++;
            } catch {}
        } else {
            try ikrar.confirmCommissioned(id, bad) {
                forgedAccepted++;
            } catch {}
        }
    }

    function refund(uint256 seed) external {
        if (ikrar.jobCount() == 0) return;
        uint256 id = _id(seed);
        uint256 before = homeowner.balance;
        try ikrar.refund(id) {
            refundedOut += homeowner.balance - before;
            payments[id]++;
        } catch {}
    }

    function wait(uint32 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 2 days));
    }
}

contract IkrarInvariantTest is Test, PqcSigner {
    Ikrar internal ikrar;
    Handler internal handler;

    function setUp() public {
        installMock();
        vm.warp(1_800_000_000);
        ikrar = new Ikrar();
        handler = new Handler(ikrar);
        targetContract(address(handler));
    }

    /// Money in equals money held plus money out; the contract never pays more than was deposited.
    function invariant_conservation() public view {
        assertEq(handler.deposited(), address(ikrar).balance + handler.paidOut() + handler.refundedOut());
        assertEq(ikrar.totalHeld(), address(ikrar).balance);
    }

    /// For every job: paid + refunded never exceed the deposit, a closed job has paid out exactly its deposit, and no
    /// job paid more than three times.
    function invariant_perJob() public view {
        uint256 n = ikrar.jobCount();
        for (uint256 id = 0; id < n; id++) {
            Ikrar.Job memory j = ikrar.jobOf(id);
            assertLe(uint256(j.paid) + j.refunded, j.deposit);
            if (j.stage == Ikrar.Stage.Released) assertEq(j.paid, j.deposit);
            if (j.stage == Ikrar.Stage.Refunded) assertEq(uint256(j.paid) + j.refunded, j.deposit);
            if (j.stage == Ikrar.Stage.Refunded) assertGt(j.refunded, 0);
            assertLe(handler.payments(id), 3);
        }
    }

    function invariant_forgedNeverAccepted() public view {
        assertEq(handler.forgedAccepted(), 0);
    }
}
