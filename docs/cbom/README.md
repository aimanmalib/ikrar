# Cryptographic inventory (CBOM)

[`cbom.json`](cbom.json) is a CycloneDX 1.6 CBOM written by QoreChain's [QoreScan](https://www.npmjs.com/package/@qorechain/qorescan)
0.1.0 on 2 December 2026 (UTC) with `pnpm cbom` ([`scripts/cbom.sh`](../../scripts/cbom.sh)). It reads only public data and needs
no key. It covers `contracts/src`, the TLS endpoint `ikrar.sasateguh.com:443`, and the testnet key state of the 7 accounts
Ikrar signs with: homeowner, installer and meter, the three demo accounts of "Run a job now", and the practice homeowner
of the classical-key drill.

| Where | What QoreScan found |
| --- | --- |
| Contract (`contracts/src/Ikrar.sol`) | ML-DSA-87 through the `pqcVerify` (`0x0A01`) and `pqcKeyStatus` (`0x0A02`) precompiles. No classical signature check in the contract's own code. |
| Accounts on the testnet | Each holds a registered ML-DSA-87 key beside its secp256k1 key; on the Native lane secp256k1 signs only together with ML-DSA-87, and on the EVM lane only inside an open window (see the classical-key drill in the README). |
| Chain (`qorechain-diana`) | secp256k1 and Keccak-256 on the EVM lane, Ed25519 for the validators' consensus keys. These belong to the chain, not to Ikrar. |
| Site TLS | TLS 1.3 with the hybrid key exchange X25519MLKEM768. The certificate chain is ECDSA, which QoreScan marks quantum-vulnerable: it comes from the certificate authority, and nothing on chain depends on it. |

QoreScan describes its output as an inventory aid, not a certification or an audit. CI runs the scan again on every push
as a step that cannot fail the build.
