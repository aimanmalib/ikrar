# Contributing

Thanks for helping. Issues and pull requests are welcome.

## Before you open a pull request

```sh
corepack enable && pnpm install
bash scripts/gerbang-ujian.sh   # forge build + lints, fmt, unit/fuzz/invariant tests, typecheck, vitest, secret scan
```

- A change to `contracts/src/Ikrar.sol` needs a Foundry test that fails without it. Money rules belong in the
  invariants in `contracts/test/IkrarInvariant.t.sol`.
- Values that may change (shares, targets, deadlines, gas, fees, endpoints) go in `config/*.json`, not in code.
- Text on the page goes in `web/locales/en.json` and `web/locales/ms.json`, with the same keys in both.
- Never commit a phrase or key. The testnet phrase lives in `state/`, which git ignores.

By contributing you agree that your work is licensed under the Apache License 2.0, like the rest of the project.
