import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { loadTestnet } from '../chain/config.js';
import { viemLane } from '../chain/evm.js';
import { loadEvidence } from '../chain/evidence.js';
import { loadArtifact, type JobsConfig } from '../chain/ikrar.js';
import { restLane } from '../chain/lane.js';
import { createApp, readJson } from './app.js';

const root = resolve(import.meta.dirname, '..');
const cfg = loadTestnet(root);
const jobs = readJson<JobsConfig>(resolve(root, 'config/jobs.json'));
const app = readJson<{ contract: string; checksPerMinute: number }>(resolve(root, 'config/app.json'));
const evidencePath = resolve(root, cfg.evidence);

const handler = createApp({
  webDir: resolve(root, 'web'),
  videoDir: process.env.IKRAR_VIDEO_DIR,
  evidence: () => loadEvidence(evidencePath, cfg),
  contract: () => app.contract,
  checksPerMinute: app.checksPerMinute,
  ctx: {
    lane: restLane({ rest: cfg.rest, denom: cfg.denom, waitMs: 30_000, pollMs: 2000 }),
    evm: viemLane({ rpc: cfg.evmRpc, chainId: cfg.evmId, waitMs: 30_000, pollMs: 2000 }),
    config: cfg,
    log: () => {},
    art: loadArtifact(root, 'config/Ikrar.abi.json'),
    jobs,
  },
});

const port = Number(process.env.PORT ?? 8080);
createServer((req, res) => void handler(req, res)).listen(port, process.env.HOST ?? '127.0.0.1', () => {
  console.log(`ikrar listening on ${port}`);
});
