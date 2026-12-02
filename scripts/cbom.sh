#!/usr/bin/env bash
# CBOM (CycloneDX) of the Ikrar deployment with QoreChain's QoreScan: the contract's Solidity, the demo site's TLS and
# the live PQC key state of every account Ikrar signs with on the testnet. Read only, no key. Writes docs/cbom/cbom.json,
# or the file given as the first argument. Adapted from aimanmalib/mentari scripts/cbom.sh (Apache-2.0).
set -euo pipefail
cd "$(dirname "$0")/.."
out=${1:-docs/cbom/cbom.json}
mapfile -t addrs < <(node -e '
  const e = require("./evidence/testnet.json");
  const a = ["homeowner", "installer", "meter"].map((r) => e.accounts[r].cosmos);
  for (const f of e.demoFunding ?? []) a.push(f.address);
  if (e.practice) a.push(e.practice.account);
  for (const x of a) console.log(x);')
args=()
for a in "${addrs[@]}"; do args+=(--address "$a"); done
pnpm exec qorescan scan --name ikrar --network testnet "${args[@]}" --tls ikrar.sasateguh.com:443 --solidity contracts/src --out "$out"
echo "cbom: ${#addrs[@]} accounts, ikrar.sasateguh.com:443, contracts/src -> $out"
