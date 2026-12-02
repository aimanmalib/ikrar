# AI usage

I'm a solo builder in Malaysia. Ikrar was built with AI coding agents, and this file says how, as the records show it.

## Workflow

- **My decision.** On 2 December 2026 (UTC) I asked my agents to enter every Build Before Q-Day category my existing entries
  (Mentari and Sisir) did not cover, without mistakes. I set the rules they work under: public claims backed by a test
  or a transaction hash, no keys in the repository, a bilingual page, and an honest Limits section.
- **Brief.** A coordinating Claude Code session read the fest rules and the gallery, picked the Post-Quantum dApp
  category for this project, and wrote a one-page brief: a solar installation escrow whose last payment depends on a
  meter reading signed with ML-DSA-87, with the track's four requirements and a timetable.
- **Build.** A second Claude Code session (model Claude Opus 5.5) built the repository from that brief in one day: the
  contract, the Foundry tests, the testnet scripts, the server, the page, the deployment and these documents. It ran
  each step on the testnet itself and recorded the hashes in `evidence/testnet.json`.
- **Funding and the audit.** The coordinating session funded the testnet account and ran the QCAI audit in my
  dashboard on the Testnet; the build session answered each finding
  (`docs/AUDIT.md`).

## What the AI wrote

All the code, tests, configuration and text in this repository, including this file. Reused code from my Sisir entry
was also written with AI agents, and is marked at the top of each file that uses it.

## What a person decided or checked

- The goal (enter the remaining categories), the quality rules above, and the choice to submit.
- The house rules the agents follow on every project: EN + BM text kept in locale files, values in config files,
  decisions recorded, tests for every claim.
- My registration for the fest, my GitHub, X and QoreX accounts, and the host that runs the demo.

## How the output was checked

Not by trust: by the gate in `scripts/gerbang-ujian.sh` (Foundry lints, unit, fuzz and invariant tests, typecheck,
vitest, gitleaks), by Playwright on Chromium and WebKit against the live site, and by the contract's behaviour on the
testnet, where each success and each refusal is a transaction or an `eth_call` anyone can repeat.
