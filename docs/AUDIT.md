# Audit notes

**The two-stage QCAI audit was not run.** On 2 December 2026 the QoreChain dashboard asked 150 test QOR for each audit
("Confirm Security Audit — Audit Cost 150 QOR"; the free daily audit was not available to this account that day). Two
stages cost 300 test QOR, and the faucet gives 100 a day. The dialog was cancelled and nothing was paid. This is the
one track requirement Ikrar does not meet, and the README says so under Limits.

What was done instead, in the same two-stage shape (draft, fix, final), with three open tools. None of them is QCAI.

| Tool | What it checks | Draft (`audit/Ikrar_draft.sol`) | Final (`contracts/src/Ikrar.sol`) |
|---|---|---|---|
| `forge lint` (Foundry 1.8.7) | Solidity lints, including reentrancy, typecasts, timestamps, ETH sends | 9 warnings: [round1-forge-lint-draft.txt](audit/round1-forge-lint-draft.txt) | 0: [round2-forge-lint-final.txt](audit/round2-forge-lint-final.txt) (empty file) |
| Slither 0.11.3, 100 detectors | static analysis | 8 results: [round1-slither-draft.txt](audit/round1-slither-draft.txt) | 8 results, the same ones, each explained below: [round2-slither-final.txt](audit/round2-slither-final.txt) |
| Sisir 1.1.0 (my other entry, a QoreChain PQC linter) | PQC precompile use: key status checks, message binding, replay | 0: [round1-sisir-draft.txt](audit/round1-sisir-draft.txt) | 0: [round2-sisir-final.txt](audit/round2-sisir-final.txt) |

The draft is the contract at commit `ba26c33`. The final contract is the one deployed (address in
[`evidence/testnet.json`](../evidence/testnet.json)).

## Every finding and what happened to it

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
