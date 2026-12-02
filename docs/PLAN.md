# Ikrar plan

**Pay the solar installer only when the panels produce.**

Ikrar is an escrow for a rooftop solar installation on the QoreChain testnet (`qorechain-diana`, EVM chain id 9800).
The homeowner deposits test QOR into the `Ikrar` contract. The money moves in three milestones, and each one needs an
ML-DSA-87 (FIPS 204) signature that the contract checks on chain:

| Milestone | Who signs | What it pays |
|---|---|---|
| M1 installed | the installer | `m1Bps` of the deposit to the installer |
| M2 commissioned | the homeowner | `m2Bps` of the deposit to the installer |
| M3 production | the meter (a signed reading of cumulative Wh) | the rest, once the reading reaches the target before the deadline |
| no production by the deadline | nobody needs to sign | the rest goes back to the homeowner |

## Track: Post-Quantum dApp

Track requirement, verbatim: "Scoped EVM window, pqcVerify, two-stage QCAI audit, Foundry or Hardhat tests."

| Requirement | Where in Ikrar |
|---|---|
| Scoped EVM window | the deposit and every milestone call go through a window opened with `allowedTargets = [Ikrar]`, `maxTxs` and `maxValue` set to the call (deposit + fee cap). Deployment uses an unscoped one-transaction window, because the chain refuses contract creation in a scoped window. |
| pqcVerify | `Ikrar.sol` calls the `pqcVerify` precompile (`0x…0a01`) for every milestone signature, after reading the signer's key from `pqcKeyStatus` (`0x…0a02`: registered, ML-DSA-87, proof of possession). |
| two-stage QCAI audit | stage 1 on the draft, every finding fixed with a test or explained in `docs/AUDIT.md`, stage 2 on the final contract; both reports in `docs/audit/`. |
| Foundry tests | unit, fuzz and invariant tests in `contracts/test/` (released + refunded never exceed the deposit; no milestone pays twice; a signature works once). |

## Rubric

| Criterion (points) | Plan |
|---|---|
| Works as described (25) | a full job on the testnet (deposit, M1, M2, M3 release) and a refund job, each transaction hash in `evidence/testnet.json`; the live page shows them from the chain |
| QoreChain tech usage (25) | `@qorechain/sdk` for key registration, proof of possession, ML-DSA-87 signing and scoped windows; precompiles in the contract; every claim backed by a hash from the listed `qor1…` address |
| Post-quantum correctness (20) | messages bound to domain tag, chain id, contract address, job id, action and nonce; forged, replayed, wrong-signer and keyless cases refused by the contract and shown live with `eth_call` |
| Originality (15) | milestone escrow where the last milestone is a post-quantum signed meter reading |
| Clarity, UX, docs (15) | judges try it with no wallet at `https://ikrar.sasateguh.com`, EN + BM; README with a two-minute path; decisions in `docs/decisions/` |

## Accounts (testnet only)

One phrase made for Ikrar, kept in `state/` (ignored by git, mode 600). Index 0 homeowner and sender of every
transaction, 1 installer, 2 meter, 3 keyless (never registered: the refused case). The homeowner is funded from the
faucet and gives the installer and the meter the fee for their key registration.

## Values that change without code

Deposit, milestone shares, target Wh, deadline, window sizes, gas limits and fees live in `config/*.json`. Page text lives in
`web/locales/{en,ms}.json`.

## Time (UTC, 2 Dec 2026)

12:30 repo + plan + accounts · 15:00 contract, tests, deploy, first proof · 17:30 live demo, README, AI_USAGE.md · 19:30 video,
cover, project card · 21:30 last push.

## Credits

The `pqcKeyStatus` decoding and window helpers follow the official example `qorechain/build-before-qday` (Apache-2.0,
Workshop 2 `01-qday-vault`) and my own Sisir entry (`aimanmalib/sisir`, Apache-2.0, built during the fest).
