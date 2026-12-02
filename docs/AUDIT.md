# Audit notes

Ikrar went through the two-stage QCAI audit from the QoreChain dashboard (Testnet, setting **Ethereum (EVM/Solidity)**),
plus three open tools in the same draft-then-final shape.

## QCAI stage 1

2 December 2026, 11:31 UTC, on `contracts/src/Ikrar.sol` at commit `53fb64a` (sha256 `b6df07e3619372c3…`, the source of the
deployed contract). Score **82**, risk MEDIUM, quantum safety "Not scored" (expected for the EVM setting; see the end of
this file). Report: [qcai-stage1-20261202.pdf](audit/qcai-stage1-20261202.pdf), text copy
[qcai-stage1-20261202.txt](audit/qcai-stage1-20261202.txt).

| # | QCAI finding | Severity | Outcome | Evidence |
|---|---|---|---|---|
| 1 | Potential reentrancy via the low-level call in `_send` | HIGH | **Not exploitable; regression test added.** Every function that pays (`confirmInstalled`, `confirmCommissioned`, `reportProduction`, `refund`) and `createJob` is `nonReentrant`, and each writes the stage, nonce, `paid`/`refunded` and `totalHeld` before the call. The recipient is never chosen by the caller: it is the installer or the homeowner fixed when the job was created. | `test_qcai1_reentrantInstallerCannotReenterAnyEntryPoint`: an installer contract calls all five entry points from its `receive` while M1 pays it; all five are refused and it is paid once. Also `test_reentrantRefundDuringPaymentIsRefused`, `invariant_conservation`. |
| 2 | Potential overflow in `uint256(job.deposit) * job.m1Bps / BPS` | MEDIUM | **False positive; regression tests added.** `deposit` is a `uint128` and a share is a `uint16`, so the product is below 2^144, far inside `uint256`; Solidity 0.8 would revert on overflow anyway. `createJob` refuses `m1Bps + m2Bps >= 10000` (`BadShares`). | `testFuzz_qcai2_sharesNeverOverflow` (deposits up to `type(uint128).max`, every share split; the installer ends with exactly the deposit), `test_qcai2_sharesOfOneHundredPercentOrMoreAreRefused`. |
| 3 | Unchecked return value from the low-level call | MEDIUM | **False positive.** `_send` checks it: `if (!ok) revert TransferFailed();`, which undoes the whole step, so no milestone is marked paid without the money moving. A refusing installer cannot block the homeowner's refund. | `test_failedTransferRevertsTheStep`. |
| 4 | Timestamp dependency | LOW | **Accepted.** Deadlines are days apart in a real job; a validator moving the clock by seconds cannot turn a missed target into a payment. A reading cannot be dated in the future. | `test_noMilestoneAfterTheDeadline`, `test_noRefundBeforeTheDeadlineOrAfterRelease`, `test_readingsMustGrowAndNotBeFromTheFuture`. |
| 5 | Potential gas limit issues with dynamic arrays and many jobs | INFO | **False positive.** Ikrar has no loop and no array in storage: jobs live in a mapping and every function touches one job, so its cost does not grow with the number of jobs. | The code: no `for` or `while` in `Ikrar.sol`. (The testnet gas figures in `evidence/testnet.json` are exactly half of each call's gas limit, the amount the chain charges at least, so they cannot show growth either way.) |

No finding needed a change to the contract, so the deployed contract is the audited source. Stage 2 runs on the same
source with the same setting; its report goes next to this one.

## Open tools, two rounds (not QCAI)

### Every open-tool finding and what happened to it

| # | Tool, rule | Where | Severity given | Outcome | Test |
|---|---|---|---|---|---|
| 1 | forge `reentrancy-eth`, Slither `arbitrary-send-eth` | `_send`: `to.call{value: amount}("")` | High (Slither), warning (forge) | Explained, not a defect. `to` is never chosen by the caller: it is the installer or the homeowner fixed in `createJob`. Every function that pays is `nonReentrant`, and the job's stage, nonce, `paid`/`refunded` and `totalHeld` are written before the call. A failed transfer reverts the whole step. | `test_reentrantRefundDuringPaymentIsRefused`, `test_failedTransferRevertsTheStep`, `invariant_conservation` |
| 2 | forge `unsafe-typecast` ×3 | `uint128(msg.value)`, `uint128(rest)`, `uint128(amount)` | warning | Explained: `msg.value` is checked against `type(uint128).max` first (`DepositTooLarge`); `rest` and `amount` are at most the job's deposit, which is a `uint128`. Each cast carries the reason in the source. | `testFuzz_paidPlusRefundedEqualsDeposit`, `invariant_perJob` |
| 3 | forge `block-timestamp` ×4, Slither `timestamp` ×4 | deadline and reading-time checks | Low | Accepted: deadlines are days apart in a real job; a validator moving the clock by seconds cannot turn a missed target into a payment. A reading also cannot be dated in the future (`BadReading`). | `test_noMilestoneAfterTheDeadline`, `test_noRefundBeforeTheDeadlineOrAfterRelease`, `test_readingsMustGrowAndNotBeFromTheFuture` |
| 4 | Slither `low-level-calls` ×3 | `_verify`, `_keyStatus` (precompiles), `_send` | Informational | Kept on purpose: a `staticcall` lets the contract treat an inactive precompile or an older answer layout as "not ready" (`PqcUnavailable`, `NotQuantumReady`) instead of reverting inside the ABI decoder. | `test_precompileFailureIsRefused`, `test_createRefusesLegacyAndWrongAlgorithmKeys` |

The forge-lint warnings are silenced in the final source only with a `forge-lint: disable-next-line` comment that says
why; the gate (`scripts/gerbang-ujian.sh`) builds with `--deny-warnings`, so a new warning fails CI.

## Post-quantum design (the QCAI quantum readiness rating shows "Not scored" for Solidity)

On the EVM the ML-DSA-87 check is done by the chain through two precompiles. Where Ikrar calls them and what each call
protects:

| Call | Where | What it protects | Tests (Foundry, mocked precompiles) | On the testnet |
|---|---|---|---|---|
| `pqcKeyStatus` (`0x…0a02`) | `_keyStatus`, from `createJob` for all three parties and from `_verify` for every signed step | a party must hold a registered ML-DSA-87 key (algorithm 1, 2,592 bytes) with a proof of possession; the key is read at signing time, so a rotated or removed key is followed | `test_createRefusesPartiesWithoutAProvenKey`, `test_createRefusesLegacyAndWrongAlgorithmKeys`, `test_rotatedOrRemovedKeyIsReadAtSigningTime` | `keyless-party` refusal (`NotQuantumReady`) |
| `pqcVerify` (`0x…0a01`) | `_verify`, from `confirmInstalled`, `confirmCommissioned`, `reportProduction` | the installer, the homeowner and the meter each sign their own step; the message binds `Ikrar:milestone:v1`, chain id, contract, job, action, signer, the job's nonce and the reading | `test_forgedSignatureIsRefused`, `test_wrongSignerIsRefused`, `test_replayedSignatureIsRefused`, `test_signatureForOneJobDoesNotWorkOnAnother`, `test_signatureForAnotherContractIsRefused`, `test_signatureForAnotherChainIsRefused`, `testFuzz_anyOtherSignatureIsRefused`, `invariant_forgedNeverAccepted` | three real ML-DSA-87 signatures per released job, and the `forged`, `replay`, `wrong-signer` refusals |

Foundry's local EVM has no QoreChain precompiles, so the tests put a stand-in at both addresses (`contracts/test/MockPqc.sol`,
a pattern from the official Workshop 2 example and Sisir). The real precompiles run on the testnet; every transaction
and refusal is listed in [`evidence/testnet.json`](../evidence/testnet.json).
