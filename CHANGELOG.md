# Changelog

## 0.2.0 — 2 December 2026 (UTC), after the independent review

- "Run a job now": one press runs a small job end to end on the testnet from separate demo accounts, every transaction
  shown as it lands; limits, balance floor and off switch in `config/demo.json`.
- "Try to steal it": a Q-Day drill where the server holds only a practice homeowner's secp256k1 key; the chain refuses
  all four attempts (send, unscoped window, early refund through the EVM lane, key replacement).
- "Check every signature again": `@qorechain/pqc` verifies every recorded milestone signature in the browser.
- "Try to cheat it": six live cases with the reason for each refusal, two replaying the exact bytes of real transactions.
- `docs/threat-model.md` (fifteen threats), QoreScan CBOM in `docs/cbom/`, film v2 (97 s).

## 0.1.0 — 2 December 2026 (UTC)

- `Ikrar.sol`: milestone escrow for a solar installation; M1 and M2 signed by the installer and the homeowner, M3 by
  the meter; refund after the deadline; every signature checked with `pqcKeyStatus` and `pqcVerify`.
- Foundry unit, fuzz and invariant tests; test gate and CI.
- Testnet setup in `chain/`: key registration with proof of possession, scoped EVM windows, three jobs and the
  recorded refusals in `evidence/testnet.json`.
- QCAI stage 1 (score 82, 5 findings): each answered in `docs/AUDIT.md`; regression tests for the reentrancy and
  overflow findings. No contract change. QCAI stage 2 on the same source: score 78, each finding answered.
- Demo at ikrar.sasateguh.com, in English and Bahasa Melayu, with live `eth_call` refusal checks.
