<p align="center"><img src="brand/logo-512.png" width="112" height="112" alt="Ikrar"></p>

<h1 align="center">Ikrar</h1>

<p align="center"><a href="https://github.com/aimanmalib/ikrar/actions/workflows/hostile.yml"><img src="https://github.com/aimanmalib/ikrar/actions/workflows/hostile.yml/badge.svg" alt="Hostile calls, hourly"></a> <a href="https://github.com/aimanmalib/ikrar/actions/workflows/ci.yml"><img src="https://github.com/aimanmalib/ikrar/actions/workflows/ci.yml/badge.svg" alt="CI"></a> <a href="LICENSE"><img src="https://img.shields.io/badge/licence-Apache--2.0-24456b" alt="Licence: Apache-2.0"></a> <img src="https://img.shields.io/badge/QoreChain-Diana%20testnet-1c2733" alt="QoreChain Diana testnet"> <img src="https://img.shields.io/badge/category-Post--Quantum%20dApp-e8b931" alt="Category: Post-Quantum dApp"></p>

<p align="center"><b>Pay the solar installer only when the panels produce.</b> · <i>Bayar pemasang solar hanya bila panel menjana.</i><br>
<a href="https://ikrar.sasateguh.com/video/ikrar.mp4"><b>▶︎ demo video, 97 s</b></a> · <a href="https://ikrar.sasateguh.com"><b>live demo, no wallet</b></a> · <a href="#judges-in-2-minutes-try-it">judges in 2 minutes</a> · <a href="#on-the-testnet">on the testnet</a> · <a href="#limits">limits</a> · <a href="AI_USAGE.md">AI usage</a> · <a href="#bahasa-melayu">Bahasa Melayu</a><br>
Built in Malaysia by <a href="https://aimanmalib.com">Aiman Malib</a> · <a href="https://sasateguh.com">Sasa Teguh</a></p>

<p align="center"><img src="docs/images/screenshot-desktop.png" width="760" alt="The Ikrar page: a meter counter reads 1,200 Wh of a 5,000 Wh target from the chain, beside the headline and the buttons Run a job now, Try to cheat it and Read the code."></p>

**Pay for production.** The meter is a post-quantum signer: the last and largest share moves only when the meter signs, with its own ML-DSA-87 key, a reading that shows the panels produced the target.

**575 hostile calls against the live contract, 0 accepted (CI hourly).** Forged and bit-flipped ML-DSA-87 signatures, exact replays of real transactions, signatures moved to another job or step, parties and callers without a post-quantum key, early refunds and malformed arguments, each refused with the error the threat model expects ([evidence](evidence/adversarial-20261202.json), [code](chain/campaign.ts), [hourly run](.github/workflows/hostile.yml)). These are `eth_call` simulations of the real contract and precompiles at the latest block: nothing is sent, and no key is needed.

A rooftop solar system is paid up front, and the homeowner only finds out months later whether it produces what was
promised. Splitting the payment into milestones helps, but someone still has to decide when a milestone is reached,
and today that is a phone call or a signature on paper.

Ikrar puts the deposit in a contract on the QoreChain testnet and releases it in three steps. Each step needs a
post-quantum signature (ML-DSA-87, NIST FIPS 204) that the contract checks itself, on chain:

| Step | Who signs | What the contract pays |
|---|---|---|
| M1 installed | the installer | 30% of the deposit to the installer |
| M2 commissioned | the homeowner | 20% to the installer |
| M3 production | the meter: a signed reading of cumulative Wh | the rest to the installer, once a reading reaches the target before the deadline |
| no production by the deadline | nobody | anyone can close the job, and the rest goes back to the homeowner |

The shares, the target and the deadline are set per job (`config/jobs.json` for the testnet runs). The meter is the
part that matters: the last and largest payment depends on energy the panels really produced, signed by a device key
that a stolen classical (secp256k1) key cannot imitate.

I built Ikrar for Build Before Q-Day: The QoreChain Developer Fest, in the Post-Quantum dApp category.

## Judges in 2 minutes: try it

No wallet needed. Open **[ikrar.sasateguh.com](https://ikrar.sasateguh.com)**.

1. Under **Run a job yourself**, press **Run a job now**. In well under a minute (18 to 35 s in our runs) the page opens a scoped window, locks a
   0.05 QOR deposit, then M1 (installer), M2 (homeowner) and a meter reading at the target land one by one, each signed
   with ML-DSA-87 and linked to the explorer, until the job is released. It runs from separate demo accounts, three
   times an hour per visitor (`config/demo.json`).
<p align="center"><img src="docs/images/screenshot-run.png" width="760" alt="Run a job yourself after one press: Released, job 9 paid the installer in full through 5 transactions, each step with its ML-DSA-87 signature size, signer and transaction link."></p>

2. The meter at the top reads job 2 from the chain: 1,200 Wh of a 5,000 Wh target, so its last payment is still held.
3. Under **Two jobs that ran on the testnet**, every row links to its transaction in the QoreChain explorer: one job
   paid in full after the meter reached 5,040 Wh, one refunded after its deadline passed.
4. Under **Steal the deposit with the homeowner's classical key**, press **Try to steal it**. The server holds only
   the secp256k1 key of a practice homeowner (job #6, 0.1 QOR locked), the key a quantum attacker could recover. It
   tries to send the account's QOR, open an unlimited EVM window, close the job early through the EVM lane, and replace
   the post-quantum key. The chain refuses all four, in its own words, and the balance and the job do not change.
<p align="center"><img src="docs/images/screenshot-steal.png" width="760" alt="The classical-key drill: four attempts, each Refused by the chain with the node's own message, and Nothing moved before and after."></p>

5. Under **Check every signature again, in your browser**, press the button: your browser takes each recorded
   milestone signature from its transaction's own calldata, rebuilds the message, fetches the signer's key from the
   chain, and verifies it with QoreChain's `@qorechain/pqc`, then shows that a copy with one byte changed fails.
6. Under **Try to cheat it**, press **Run it** on any of the six cases. The page asks the testnet contract, right then,
   to accept a forged meter signature, a replayed signature (including the exact bytes of two real transactions), an
   installer with no post-quantum key, or an early refund.
   It sends nothing and spends nothing (it is an `eth_call`), and shows the contract's own error and the block number.

<p align="center"><img src="docs/images/screenshot-cheat.png" width="760" alt="The Try to cheat it section: the forged meter signature case shows Refused by the contract: BadSignature, with a block number."></p>

To run the tests yourself:

```sh
git clone --recursive https://github.com/aimanmalib/ikrar && cd ikrar
corepack enable && pnpm install
bash scripts/gerbang-ujian.sh    # forge build + lint, unit/fuzz/invariant tests, typecheck, vitest, gitleaks
```

## How it works

[`contracts/src/Ikrar.sol`](contracts/src/Ikrar.sol) holds every job. A signed step goes through `_verify`:

1. read the signer's key from the **`pqcKeyStatus`** precompile (`0x…0a02`) and refuse it unless it is registered,
   ML-DSA-87 (algorithm 1, 2,592 bytes) and has a proof of possession;
2. rebuild the message the signer must have signed: the tag `Ikrar:milestone:v1`, the chain id, this contract, the job,
   the step, the signer, the job's nonce and, for a reading, the Wh and the reading time;
3. check the 4,627-byte signature with the **`pqcVerify`** precompile (`0x…0a01`);
4. move the nonce and the stage, then pay. Every paying function is `nonReentrant`.

The signer never has to send a transaction. On the testnet the homeowner's account carried all the signatures; the
installer and the meter only signed. A signature works once, on one job, one step, one contract and one chain.

**What is signed, and where.** The full threat model, with fifteen threats and the test or testnet record for each,
is in [`docs/threat-model.md`](docs/threat-model.md).

| Action | Signed by | Key | Checked by |
|---|---|---|---|
| Open a scoped EVM window | the homeowner | secp256k1 + ML-DSA-87 (hybrid) | the chain |
| Deposit (`createJob`) | the homeowner sends it | secp256k1, only inside that window | the chain (window) and Ikrar (all three parties quantum-ready) |
| M1 installed | the installer | ML-DSA-87 | `Ikrar._verify` with `pqcVerify` |
| M2 commissioned | the homeowner | ML-DSA-87 | `Ikrar._verify` with `pqcVerify` |
| Meter reading | the meter | ML-DSA-87 | `Ikrar._verify` with `pqcVerify` |
| Refund after the deadline | nobody | none | `Ikrar.refund` |

A leaked classical key can do nothing outside an open window, and inside one it can only reach Ikrar, where every
payment needs an ML-DSA-87 signature from the right party.

**Scoped EVM windows.** On QoreChain an EVM transaction is accepted only inside a window opened by a transaction signed
with both keys (secp256k1 and ML-DSA-87). Ikrar opens each window for exactly the calls it needs: one allowed target,
the Ikrar contract; a transaction count; and a value cap equal to the deposit plus the gas limit × fee cap of each call
([`chain/window.ts`](chain/window.ts)). The release job's window allowed 5 transactions and 3.84375 QOR. The deployment
is the one exception: the chain refuses a contract creation in a scoped window, so it got a one-transaction window with
no target list.

The [`chain/`](chain) folder registers the keys with proof of possession, opens the windows, runs the jobs, signs with
`@qorechain/sdk` and records everything in [`evidence/testnet.json`](evidence/testnet.json). Before signing, it reads
`milestoneMessage` from the deployed contract and stops unless it matches the message built locally.

## On the testnet

Contract `0x333d6dd1d4df71977235e646d073993f37e6a607` on `qorechain-diana` (EVM chain id 9800), deployed in
[0xf84871e8…74dc](https://explore.qore.network/tx/0xf84871e87b4e8ad329b84125c0df014b7aca0b4ca8c4daab1efea452390d74dc?network=testnet).
Every transaction below was sent from the homeowner account `qor14cvwqfxxn38spppl8yrftm0yuhzs5w5xkygug6`
(`0xaE18E024C69C4f00843f390695edE4e5C50a3A86`), which holds a registered ML-DSA-87 key.

| Job | Step | Signed by | Transaction | Paid |
|---|---|---|---|---|
| 0, released | deposit 3 QOR | homeowner (sender) | [0x93f9f1fc…f468](https://explore.qore.network/tx/0x93f9f1fc47a0a35418f061070251a7be21cabb38cd18832e2f737e8366edf468?network=testnet) | |
| | M1 installed | installer | [0x093e99c4…d701](https://explore.qore.network/tx/0x093e99c480c14ea93e90547b52f73e8ad9b071d9c68718f7ec497453789ad701?network=testnet) | 0.9 QOR |
| | M2 commissioned | homeowner | [0x45e1183a…e6fb](https://explore.qore.network/tx/0x45e1183afad694e281e177d1805b5062cbae93a8f9288f747835819584e5e6fb?network=testnet) | 0.6 QOR |
| | reading 2,100 Wh | meter | [0x2c02ca3d…189d](https://explore.qore.network/tx/0x2c02ca3de0e3bc2132e4336891c8ee56ef1832f3651ee957532d46298018189d?network=testnet) | nothing (below target) |
| | reading 5,040 Wh | meter | [0x72fdad8a…4681](https://explore.qore.network/tx/0x72fdad8ae9be9c888a21b18c5f8e0c4da41c90cc84f559ba2fea850b86b84681?network=testnet) | 1.5 QOR, the rest |
| 1, refunded | deposit 2 QOR | homeowner (sender) | [0x9f149340…0ea6](https://explore.qore.network/tx/0x9f149340789de2cd3f2ca91c6e5263bc20735407f6efb74c42dae78e96f20ea6?network=testnet) | |
| | M1 installed | installer | [0x5916390a…a11a](https://explore.qore.network/tx/0x5916390a2b7db9c187d7e0cc44a08474a57c49e8a0fc0af11f3f04991b4ca11a?network=testnet) | 0.6 QOR |
| | refund after the 150-second deadline | nobody | [0x276723a8…64c0](https://explore.qore.network/tx/0x276723a80bea9dbd9f012ab1103024b95f736984bc90d661aee3c4a1d27b64c0?network=testnet) | 1.4 QOR back |
| 2, open | deposit 1 QOR, M1, M2, reading 1,200 Wh | installer, homeowner, meter | [0xd139b93b…1e64](https://explore.qore.network/tx/0xd139b93b18f2791f162227f3539513b606a22416c3bfe55d5070c6aa19641e64?network=testnet) and three more in the evidence file | 0.5 QOR so far |

The ML-DSA-87 keys were registered with a proof of possession in Native-lane transactions `005F04AA…F28B` (homeowner),
`286440FD…F4C0` (installer) and `6254FDAF…3ADC` (meter). The keyless account `qor125fp5mew5sg2etaeeaq2xrkzpf42y002684dly`
never registered one.

Refusals, read with `eth_call` (`pnpm chain probes`). The page runs all but "wrong signer" live, and says why each one is refused:

| Case | What was tried | Contract error | Block |
|---|---|---|---|
| forged | a reading signed by a fresh ML-DSA-87 key, not the meter's | `BadSignature` | 11,152,067 |
| replay | the installer's real M1 signature, already used, sent as a reading | `BadSignature` | 11,152,068 |
| replay reading | the exact bytes of the meter's real 1,200 Wh reading transaction ([0xf7fa3ade…add8](https://explore.qore.network/tx/0xf7fa3adeef43943bece5e1c841602ac1a92e4acf1b0fbb8750d9866534afadd8?network=testnet)), sent again | `BadReading` | 11,152,069 |
| replay M1 | the exact bytes of job 0's real M1 transaction ([0x093e99c4…d701](https://explore.qore.network/tx/0x093e99c480c14ea93e90547b52f73e8ad9b071d9c68718f7ec497453789ad701?network=testnet)), sent again | `WrongStage` | 11,152,070 |
| wrong signer | a reading signed by the homeowner's real registered key | `BadSignature` | 11,152,071 |
| keyless party | a new job naming the keyless account as installer | `NotQuantumReady` | 11,152,072 |
| early refund | closing job 2 before its deadline | `NotPastDeadline` | 11,152,072 |

**Q-Day drill, classical key only** (`pnpm chain steal-run`, the same code the page runs). The practice homeowner
`qor1c9j2uy949auf9nvzfdsndezgxmy5sjyf3qn0u5` holds a registered ML-DSA-87 key and is the homeowner of job #6
([0xdb650076…](https://explore.qore.network/tx/0xdb650076f313d5fa157386abea7acd446f4952b07ab9959ab55b799e75cc023b?network=testnet)). Signed with its
secp256k1 key alone:

| Attempt | The chain's answer |
|---|---|
| send the account's QOR to the thief | code 20: "has a registered PQC key and must include the hybrid signature extension" |
| open an EVM window with no limits | code 20, the same |
| call `refund` on the job through the EVM lane | "the EVM authorisation window … does not admit this transaction" |
| register the thief's own ML-DSA-87 key | code 234: "PQC key maintenance from a keyed account needs the hybrid signature" |

Balance, sequence, EVM nonce, window, key and job state were the same before and after (`stealDrill` in the evidence file).

And two refusals by the chain itself, before any contract ran: in a window scoped to Ikrar
(`DA878FC7…6CA3`), a 0.01 QOR transfer to another address was refused ("the window does not list" that address), and
a 1 QOR deposit to Ikrar was refused because it was above the window's value cap.

## Tests

`bash scripts/gerbang-ujian.sh` runs everything CI runs:

- **On the testnet, with the real precompiles**: `pnpm chain probes` sends every refusal case as an `eth_call` to the
  deployed contract, so `pqcKeyStatus` and `pqcVerify` themselves reject the forged, replayed and wrong-signer signatures;
  the page runs the same cases live.
- **Foundry**: 24 unit tests, 4 fuzz tests (512 runs each) and 3 invariants (256 runs × 64 calls) in
  [`contracts/test/`](contracts/test). The invariants check that money in equals money held plus money out, that paid
  plus refunded never exceeds a job's deposit, that a released job paid exactly its deposit, and that a forged
  signature is never accepted. The precompiles are replaced by a stand-in in `MockPqc.sol`; the real ones are shown on
  the testnet above. Forge prints "29 tests passed": it counts the invariant contract once.
- **vitest**, 15 tests: message layout, the ABI copy, the server (path traversal, rate limit, video byte ranges,
  the signature it keeps private, versioned asset URLs) and the run button (one run at a time, limits, balance floor,
  off switch, failure) and the classical-key drill endpoint.
- **Playwright**, 6 tests on desktop Chromium and on WebKit as an iPhone 13, against the live site: the jobs load from
  the chain, cheat buttons get `BadSignature` and `WrongStage` with their reasons, no horizontal scroll, the Bahasa
  Melayu switch (including results already on the page), the classical-key drill refused four times, every signature valid in the browser and every altered
  copy rejected, and (WebKit only, one real run per pass) a job run from the page to `Released`.
- **QoreScan** writes the cryptographic inventory in [`docs/cbom/`](docs/cbom/README.md); CI runs it again on every push.
- `forge build --deny-warnings` (Foundry's lints), `forge fmt --check`, `tsc`, and `gitleaks` over the history and the
  working tree.

## Audit

QCAI stage 1 (QoreChain dashboard, Testnet, Ethereum EVM/Solidity setting) scored the deployed source **82**, risk
medium, with 5 findings. [`docs/AUDIT.md`](docs/AUDIT.md) answers each one with a named regression test or the reason it
does not apply, and links the report. Stage 2, on the same source with the same setting, scored **78** with 5 findings (two repeated, one similar, two new), each answered in the same file. The draft and the final contract were also checked
with `forge lint`, Slither 0.11.3 and Sisir, labelled there as not QCAI. It also lists where `pqcVerify` and
`pqcKeyStatus` are called and which tests cover each call.

## Limits

- "Run a job now" signs with three demo accounts whose phrase is on the demo server (mounted read-only, outside the
  image), funded with a few test QOR and limited per visitor, per day and by a balance floor. They are not the project
  accounts listed above.
- The meter is simulated: its ML-DSA-87 key lives in the setup on my server, not in a real meter. A real deployment
  needs the key inside the meter's secure element, and a way to trust that the meter measures honestly.
- Readings are cumulative Wh and must grow. A meter that lies by reporting more than it measured would get paid;
  Ikrar proves who signed, not that the sun shone.
- The deposit is native test QOR, not a stable token, so a scoped window's value cap can bound it.
- Testnet only. The contract has no owner, no pause and no upgrade path: a defect means a new deployment.
- On the testnet the receipts report half of each call's gas limit as gas used, while the explorer shows the fee
  as the full limit at the fee cap (0.16875 QOR for a 1.5M-gas call of the first jobs). The demo runs therefore use
  tight limits from measured estimates (`config/demo.json`).

## AI disclosure

I'm a solo builder. I built Ikrar with AI coding agents (Claude Code), and [AI_USAGE.md](AI_USAGE.md) says what they
wrote and what I decided.

## Built during the fest

Every commit in this repository was made on 2 December 2026 (UTC), during the fest. Some code is reused from my other
fest entry, Sisir, and is credited below.

## Credits

- QoreChain's official example [`qorechain/build-before-qday`](https://github.com/qorechain/build-before-qday)
  (Apache-2.0), Workshop 2 `01-qday-vault`: the precompile addresses, the stand-in precompile pattern for Foundry tests,
  and the two-stage audit layout.
- [`aimanmalib/sisir`](https://github.com/aimanmalib/sisir) (Apache-2.0, my own entry, built during the fest):
  `pqcKeyStatus` decoding, the REST and EVM lanes, the actor, window and account-file helpers, the test gate and the
  deploy script. Each reused file says so at the top.
- Packages: `@qorechain/sdk` 0.14.0 (key registration, proof of possession, ML-DSA-87 signing, windows, the
  classical-only signer of the drill), `@qorechain/pqc` 0.2.3 (ML-DSA-87 verification in the browser, bundled into
  `web/vendor/pqc.js` by `scripts/build-pqc.mjs`), `@qorechain/qorescan` 0.1.0 (the CBOM), `viem`, `esbuild`,
  `forge-std`, `tsx`, `vitest`, `@playwright/test`. Font: Archivo (SIL Open Font License), from Google Fonts.

## Licence

[Apache License 2.0](LICENSE). Copyright 2026 Aiman Malib.

## Work with Sasa Teguh

I built this project. I run [Sasa Teguh](https://sasateguh.com), a studio in Malaysia that builds websites found on Google and in AI answers, and sets up systems like this one for businesses.

[Book a call](https://sasateguh.com/book) · hello@sasateguh.com · [More from Sasa Teguh](https://github.com/sasateguh)

## Bahasa Melayu

**575 panggilan bermusuh terhadap kontrak hidup, 0 diterima (CI setiap jam):** tandatangan palsu dan diubah, main semula transaksi sebenar, pihak tanpa kunci pasca-kuantum dan hujah salah, semuanya ditolak dengan ralat yang dijangka ([bukti](evidence/adversarial-20261202.json)). Ini simulasi `eth_call` atas kontrak dan prakompil sebenar: tiada apa dihantar.

**Juri dalam 2 minit:** buka [ikrar.sasateguh.com/?lang=ms](https://ikrar.sasateguh.com/?lang=ms) tanpa dompet, tekan "Jalankan kerja sekarang", kemudian "Cuba curi" dan "Semak tandatangan"; video 97 saat di [ikrar.sasateguh.com/video/ikrar.mp4](https://ikrar.sasateguh.com/video/ikrar.mp4).

Ikrar ialah escrow untuk pemasangan solar atas bumbung di testnet QoreChain. Pemilik rumah mendeposit QOR ujian ke dalam
kontrak, dan pemasang dibayar dalam tiga langkah: M1 dipasang (ditandatangani pemasang), M2 ditauliah (ditandatangani
pemilik rumah) dan M3 penjanaan, iaitu bacaan meter yang ditandatangani meter. Setiap tandatangan ialah ML-DSA-87 dan
disemak oleh kontrak sendiri dengan prakompil `pqcVerify`, selepas membaca kunci penandatangan dari `pqcKeyStatus`.
Jika meter belum mencapai sasaran pada tarikh akhir, sesiapa boleh menutup kerja itu dan bakinya pulang kepada pemilik
rumah. Cuba dalam pelayar, tanpa dompet, dalam Bahasa Melayu di
[ikrar.sasateguh.com/?lang=ms](https://ikrar.sasateguh.com/?lang=ms): bahagian "Cuba menipunya" meminta kontrak di
testnet menerima tandatangan palsu atau yang diulang, dan memaparkan ralat kontrak itu sendiri dan sebabnya. Butang
"Jalankan kerja sekarang" menjalankan satu kerja kecil di testnet dari akaun demo dalam kurang dari seminit: tetingkap
berskop, deposit 0.05 QOR, M1, M2 dan bacaan meter, setiap satu transaksi sebenar. Butang "Cuba curi" ialah latihan
Q-Day: pelayan hanya memegang kunci secp256k1 akaun latihan, dan rantai menolak keempat-empat cubaan mengambil wangnya.
Pelayar anda juga boleh menyemak semula setiap tandatangan dengan `@qorechain/pqc`. Audit QCAI dua peringkat memberi
skor 82 dan 78 atas sumber yang sama, dan setiap dapatan dijawab dalam `docs/AUDIT.md`. Dokumentasi lain dalam repositori ini
dalam bahasa Inggeris.
