# Threat model

What Ikrar protects, who might attack it, and what stops them. Each control points to the code and to the test or the
testnet record that shows it.

## What is worth protecting

1. **The deposit.** Money held for a job must leave only to the installer, for a milestone its signer approved, or back
   to the homeowner after the deadline. Never more than the deposit, never twice.
2. **The meaning of a signature.** A milestone signature must approve one step of one job on one contract and one chain,
   once.
3. **The meter's word.** The last and largest share depends on a reading only the meter's key can sign.

Out of scope: whether the meter measures honestly (Ikrar proves who signed a reading, not that the sun shone), the
solar hardware, and the safety of the QoreChain chain itself.

**Tested live:** `pnpm hostile` sends 575 hostile calls drawn from T1–T9 to the deployed contract as `eth_call` simulations; all 575 were refused with the expected error ([evidence/adversarial-20261202.json](../evidence/adversarial-20261202.json)), and a GitHub Actions job repeats a small batch every hour until 16 December 2026 (UTC).

## Threats and controls

| # | Threat | Control | Where it is shown |
| --- | --- | --- | --- |
| T1 | A forged milestone: someone without the signer's ML-DSA-87 key signs M1, M2 or a reading | `_verify` reads the signer's key from `pqcKeyStatus` (registered, ML-DSA-87, 2,592 bytes, proof of possession) and checks the 4,627-byte signature with `pqcVerify` | `test_forgedSignatureIsRefused`, `testFuzz_anyOtherSignatureIsRefused`, `invariant_forgedNeverAccepted`; testnet `forged` (BadSignature) |
| T2 | The wrong party signs: the homeowner signs the meter's reading, or the installer approves commissioning | The message names the signer the contract expects for that step (installer for M1, homeowner for M2, meter for readings), and the key is that party's | `test_wrongSignerIsRefused`; testnet `wrong-signer` (BadSignature) |
| T3 | A real signature is replayed: on the same job, another job, another contract or another chain | The signed message binds the domain tag, chain id, contract, job, step, signer and the job's nonce, which moves on every signed step | `test_replayedSignatureIsRefused`, `test_signatureForOneJobDoesNotWorkOnAnother`, `test_signatureForAnotherContractIsRefused`, `test_signatureForAnotherChainIsRefused`; testnet `replay` |
| T4 | A party without a post-quantum key joins a job, so one of its steps could later be signed by a broken classical key | `createJob` requires the homeowner, the installer and the meter to be quantum-ready | `test_createRefusesPartiesWithoutAProvenKey`; testnet `keyless-party` (NotQuantumReady) |
| T5 | A key is rotated or removed after the job starts | Keys are read at signing time, never stored | `test_rotatedOrRemovedKeyIsReadAtSigningTime` |
| T6 | Paying twice, or more than the deposit | Steps run in order (stage machine); `paid + refunded` can never pass the deposit; `totalHeld` equals the balance | `test_milestonesMustComeInOrder`, `testFuzz_paidPlusRefundedEqualsDeposit`, `invariant_conservation`, `invariant_perJob` |
| T7 | Re-entry while a payee is paid | `nonReentrant` on every entry point; state written before the transfer; payee fixed at creation | `test_qcai1_reentrantInstallerCannotReenterAnyEntryPoint`, `test_reentrantRefundDuringPaymentIsRefused` |
| T8 | A late or invented reading | Readings must grow, cannot be dated in the future, and are refused after the deadline | `test_readingsMustGrowAndNotBeFromTheFuture`, `test_noMilestoneAfterTheDeadline` |
| T9 | The homeowner takes the deposit back early, or an installer blocks the refund | `refund` only after the deadline; a payee that refuses QOR reverts only its own step | `test_noRefundBeforeTheDeadlineOrAfterRelease`, `test_failedTransferRevertsTheStep`; testnet `early-refund` (NotPastDeadline) |
| T10 | An admin key is stolen | There is no admin: no owner, pause or upgrade. A defect means a new deployment | the contract source |
| T11 | A leaked classical (secp256k1) key of the homeowner's account sends EVM transactions | The chain accepts an EVM transaction only inside a window opened by a hybrid-signed (secp256k1 + ML-DSA-87) Native transaction. Ikrar scopes each window: one target (Ikrar), a transaction count, a value cap. Inside it, the chain itself refused a transfer to another address and a deposit above the cap | `windowRefusals` in `evidence/testnet.json` (`refusedBy: chain`) |
| T12 | A key leaks from the repository, the image or the logs | The testnet phrase lives in `state/` (ignored by git, mode 600) and is never printed; the image is built from a clean `git archive`; the demo server holds no key; gitleaks scans the history and the working tree in CI | `scripts/gerbang-ujian.sh`, `Dockerfile` |
| T13 | The live check buttons are used to load the server or the RPC | Read-only `eth_call`s only, a per-client limit (`checksPerMinute` in `config/app.json`), fixed cases, no user input reaches the chain | `test/server.test.ts` |
| T14 | The "Run a job now" button is used to drain the demo accounts or to load the chain | Separate demo phrase (never the project accounts), mounted read-only from outside the image; one run at a time (others watch it), per-client and per-UTC-day limits, a balance floor and an off switch, all in `config/demo.json`; each run is capped by its own scoped window (Ikrar only, four calls, deposit + fees) | `test/run.test.ts` (join, limits, floor, switch, failure); live run in `e2e/page.spec.ts` on WebKit (iPhone 13) |
| T15 | Q-Day: an attacker recovers the homeowner's secp256k1 key and tries to take the deposit or the account | The chain asks for the hybrid signature with the registered ML-DSA-87 key on a bank send, on opening an EVM window and on any key change; without a window the EVM lane refuses the account's transactions. The server holds only that classical key for the drill, never the ML-DSA-87 key | `stealDrill` in `evidence/testnet.json` (four refusals, state unchanged) and the live "Try to steal it" button; `test/server.test.ts`; e2e on WebKit |

## What is signed, and where

| Action | Signed by | Key | Checked by | Lane |
| --- | --- | --- | --- | --- |
| Register a post-quantum key | each account, with a proof of possession bound to the account and chain | ML-DSA-87 (+ the classical key, the only classical-only transaction) | the chain | Native |
| Open a scoped EVM window | the homeowner | hybrid: secp256k1 + ML-DSA-87 | the chain | Native |
| Deposit (`createJob`) | the homeowner sends it | secp256k1 inside the scoped window | the chain (window) + `Ikrar` (all three parties quantum-ready) | EVM |
| M1 installed | the installer | ML-DSA-87 over the milestone message | `Ikrar._verify` with `pqcVerify` | EVM (carried by the homeowner's account) |
| M2 commissioned | the homeowner | ML-DSA-87 | `Ikrar._verify` with `pqcVerify` | EVM |
| Meter reading | the meter | ML-DSA-87 over the reading (cumulative Wh, time) | `Ikrar._verify` with `pqcVerify` | EVM |
| Refund after the deadline | nobody needs to sign | — | `Ikrar.refund` (deadline passed) | EVM |

## Known limits

- **The meter's key lives on my server**, in the testnet setup, not in a meter's secure element. Whoever holds the server
  can sign readings. A real deployment puts the key in the meter.
- **A meter that lies** with its own key gets the installer paid. Ikrar makes the reading attributable and final; it does
  not measure the panels.
- **The classical key still sends the EVM transactions** that carry the signatures. That key alone can do nothing outside
  an open scoped window (T11), and inside one it can only reach Ikrar, where every payment needs an ML-DSA-87 signature.
