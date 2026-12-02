# Changelog

## 0.1.0 — 2 December 2026 (UTC)

- `Ikrar.sol`: milestone escrow for a solar installation; M1 and M2 signed by the installer and the homeowner, M3 by
  the meter; refund after the deadline; every signature checked with `pqcKeyStatus` and `pqcVerify`.
- Foundry unit, fuzz and invariant tests; test gate and CI.
- Testnet setup in `chain/`: key registration with proof of possession, scoped EVM windows, three jobs and the
  recorded refusals in `evidence/testnet.json`.
- QCAI stage 1 (score 82, 5 findings): each answered in `docs/AUDIT.md`; regression tests for the reentrancy and
  overflow findings. No contract change. QCAI stage 2 on the same source: score 78, each finding answered.
- Demo at ikrar.sasateguh.com, in English and Bahasa Melayu, with live `eth_call` refusal checks.
