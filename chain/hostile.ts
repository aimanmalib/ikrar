// Hostile campaign runner. `pnpm hostile` = full run (scale 1, ~575 attempts) written to evidence/adversarial-<UTC date>.json;
// `pnpm hostile --scale 0.05 --no-write` = the small hourly CI batch. Exit 1 when any attempt is accepted or refused
// with an unexpected error.
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadInputs, runCampaign } from './campaign.js';

const root = resolve(import.meta.dirname, '..');
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const scale = Number(arg('--scale') ?? 1);
const write = !process.argv.includes('--no-write');
const { abi, ev, rpc, chainId } = loadInputs(root);
let commit = process.env.GITHUB_SHA?.slice(0, 7) ?? '';
try { commit ||= execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim(); } catch { /* no git */ }
const r = await runCampaign({ rpc, chainId, abi, ev, scale, concurrency: Number(arg('--concurrency') ?? 4), commit });
for (const [k, c] of Object.entries(r.classes)) console.log(`${k.padEnd(15)} ${String(c.attempts).padStart(4)} attempts, ${c.refused} refused: ${Object.entries(c.reasons).map(([x, n]) => `${x} ${n}`).join(', ')}`);
console.log(`total ${r.total}, accepted ${r.accepted}, unexpected ${r.unexpected}, blocks ${r.startBlock}-${r.endBlock}, eth_call against ${r.contract}`);
if (write) {
  const path = resolve(root, `evidence/adversarial-${r.startedAt.slice(0, 10).replaceAll('-', '')}.json`);
  writeFileSync(path, JSON.stringify(r, null, 2) + '\n');
  console.log(`wrote ${path}`);
}
if (r.accepted > 0 || r.unexpected > 0) {
  console.error(JSON.stringify(r.samplesOfUnexpected, null, 2));
  process.exit(1);
}
