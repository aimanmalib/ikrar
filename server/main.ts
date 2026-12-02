import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { loadTestnet } from '../chain/config.js';
import { viemLane } from '../chain/evm.js';
import { loadEvidence } from '../chain/evidence.js';
import { loadArtifact, type JobsConfig } from '../chain/ikrar.js';
import { restLane } from '../chain/lane.js';
import { createApp, readJson } from './app.js';
import { demoParties, runDemo, type DemoConfig } from '../chain/demo.js';
import { createRunner } from './run.js';
import { existsSync } from 'node:fs';
import type { Hex } from 'viem';
import { readClassicalKey, stealDrill } from '../chain/steal.js';

const root = resolve(import.meta.dirname, '..');
const cfg = loadTestnet(root);
const jobs = readJson<JobsConfig>(resolve(root, 'config/jobs.json'));
const app = readJson<{ contract: string; checksPerMinute: number }>(resolve(root, 'config/app.json'));
const evidencePath = resolve(root, cfg.evidence);

const ctx = {
  lane: restLane({ rest: cfg.rest, denom: cfg.denom, waitMs: 60_000, pollMs: 2000 }),
  evm: viemLane({ rpc: cfg.evmRpc, chainId: cfg.evmId, waitMs: 60_000, pollMs: 2000 }),
  config: cfg,
  log: () => {},
  art: loadArtifact(root, 'config/Ikrar.abi.json'),
  jobs,
};
const runner = createRunner({
  cfg: () => readJson<DemoConfig>(resolve(root, 'config/demo.json')),
  ctx,
  contract: () => app.contract,
  accountsFile: process.env.IKRAR_DEMO_ACCOUNTS,
  parties: (file, c) => demoParties(file, c, cfg),
  run: runDemo,
  balance: (cosmos) => ctx.lane.balance(cosmos),
});

const classicalFile = process.env.IKRAR_PRACTICE_KEY;
const demo = readJson<DemoConfig & { practice?: { perIpPerMinute: number } }>(resolve(root, 'config/demo.json'));
const steal =
  classicalFile && existsSync(classicalFile)
    ? {
        perIpPerMinute: demo.practice?.perIpPerMinute ?? 2,
        run: () => {
          const ev = loadEvidence(evidencePath, cfg);
          const thief = ev.accounts.keyless!;
          return stealDrill(ctx, app.contract as Hex, readClassicalKey(classicalFile), { cosmos: thief.cosmos, evm: thief.evm as Hex });
        },
      }
    : undefined;

const handler = createApp({
  runner,
  steal,
  webDir: resolve(root, 'web'),
  videoDir: process.env.IKRAR_VIDEO_DIR,
  evidence: () => loadEvidence(evidencePath, cfg),
  contract: () => app.contract,
  checksPerMinute: app.checksPerMinute,
  ctx,
});

const port = Number(process.env.PORT ?? 8080);
createServer((req, res) => void handler(req, res)).listen(port, process.env.HOST ?? '127.0.0.1', () => {
  console.log(`ikrar listening on ${port}`);
});
