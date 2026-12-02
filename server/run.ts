import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { Hex } from 'viem';
import { parseEther } from 'viem';
import { DEMO_STEPS, type DemoConfig, type DemoParties, type DemoStep } from '../chain/demo.js';
import type { IkrarCtx } from '../chain/ikrar.js';

/**
 * "Run a job now" on the server: one run at a time (a second visitor watches the same run), limits per client per hour
 * and per UTC day, a balance floor and an off switch, all from config/demo.json. Runs are kept in memory only.
 */

export interface Run {
  id: string;
  status: 'running' | 'done' | 'failed';
  startedAt: string;
  finishedAt?: string;
  jobId?: string;
  stage?: string;
  steps: DemoStep[];
  expected: string[];
  error?: string;
}

export interface RunnerDeps {
  cfg: () => DemoConfig;
  ctx: IkrarCtx;
  contract: () => string;
  /** Path of the demo phrase file; absent = the button is off. */
  accountsFile?: string;
  parties: (file: string, cfg: DemoConfig) => Promise<DemoParties>;
  run: (ctx: IkrarCtx, at: Hex, p: DemoParties, cfg: DemoConfig, onStep: (s: DemoStep, jobId?: string) => void) => Promise<{ jobId: string; stage: string }>;
  /** Balance of the demo homeowner in uqor. */
  balance: (cosmos: string) => Promise<bigint>;
  now?: () => number;
}

export type StartResult =
  | { ok: true; run: Run; joined: boolean }
  | { ok: false; status: 403 | 429 | 503; error: string; code: 'off' | 'setup' | 'contract' | 'day' | 'hour' | 'low' };

export function createRunner(d: RunnerDeps) {
  const now = d.now ?? Date.now;
  const runs: Run[] = [];
  const perIp = new Map<string, number[]>();
  let day = '';
  let dayCount = 0;
  let parties: Promise<DemoParties> | undefined;
  let current: Run | undefined;

  const unavailable = (): { code: 'off' | 'setup' | 'contract'; error: string } | undefined => {
    const c = d.cfg();
    if (!c.enabled) return { code: 'off', error: 'the run button is switched off' };
    if (!d.accountsFile || !existsSync(d.accountsFile)) return { code: 'setup', error: 'the demo accounts are not set up on this server' };
    if (!d.contract()) return { code: 'contract', error: 'the contract is not deployed yet' };
    return undefined;
  };
  const available = () => unavailable()?.error;

  async function start(client: string): Promise<StartResult> {
    if (current?.status === 'running') return { ok: true, run: current, joined: true };
    const off = unavailable();
    if (off) return { ok: false, status: 503, ...off };
    const c = d.cfg();
    const t = now();
    const today = new Date(t).toISOString().slice(0, 10);
    if (today !== day) {
      day = today;
      dayCount = 0;
    }
    if (dayCount >= c.perDay) return { ok: false, status: 429, code: 'day', error: `today's ${c.perDay} runs are used; the recorded jobs below still show every step` };
    const mine = (perIp.get(client) ?? []).filter((x) => t - x < 3_600_000);
    if (mine.length >= c.perIpPerHour) return { ok: false, status: 429, code: 'hour', error: `${c.perIpPerHour} runs per hour from one address; try again later` };
    parties ??= d.parties(d.accountsFile!, c);
    const p = await parties;
    const floor = BigInt(Math.round(Number(c.floorQor) * 1e6));
    const bal = await d.balance(p.homeowner.cosmos);
    if (bal < floor + parseEther(c.depositQor) / 10n ** 12n) return { ok: false, status: 503, code: 'low', error: 'the demo account is low on test QOR; the recorded jobs below still show every step' };

    mine.push(t);
    perIp.set(client, mine);
    if (perIp.size > 5000) perIp.clear();
    dayCount++;
    const run: Run = { id: randomUUID(), status: 'running', startedAt: new Date(t).toISOString(), steps: [], expected: [...DEMO_STEPS] };
    current = run;
    runs.unshift(run);
    runs.splice(c.keepRuns);
    d.run(d.ctx, d.contract() as Hex, p, c, (s, jobId) => {
      run.steps.push(s);
      if (jobId) run.jobId = jobId;
    })
      .then((r) => {
        run.status = 'done';
        run.stage = r.stage;
        run.jobId = r.jobId;
      })
      .catch((e: unknown) => {
        run.status = 'failed';
        run.error = (e instanceof Error ? e.message : String(e)).split('\n')[0]!.slice(0, 300);
      })
      .finally(() => {
        run.finishedAt = new Date(now()).toISOString();
      });
    return { ok: true, run, joined: false };
  }

  return {
    start,
    get: (id: string) => runs.find((r) => r.id === id),
    recent: () => runs.map((r) => ({ ...r })),
    status: () => ({ available: !available(), reason: available() ?? null, running: current?.status === 'running' ? current.id : null, today: dayCount }),
  };
}

export type Runner = ReturnType<typeof createRunner>;
