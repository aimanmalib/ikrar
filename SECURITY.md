# Security policy

Ikrar runs on the QoreChain Diana testnet only. Test QOR has no value, but I still want to hear about anything that
breaks what the contract or the demo promises.

## Reporting

Please do not open a public issue. E-mail hello@sasateguh.com with "Ikrar security" in the subject; it reaches only
the maintainer. Say what you found, how to reproduce it, and what it lets an attacker do. I aim to answer within 7 days.

## In scope

- `contracts/src/Ikrar.sol`: paying a milestone without the right ML-DSA-87 signature, paying twice, paying more than
  a job's deposit, reusing a signature, or blocking a refund after the deadline.
- The demo server (`server/`): reading files outside `web/`, making it send a transaction, or leaking a key.
- Anything in the repository or its history that looks like a secret.

## Out of scope

- The QoreChain chain, its precompiles and the QoreX wallet. Report those to QoreChain.
- A meter that signs a false reading with its own key: Ikrar proves who signed, not what was measured (README, Limits).
