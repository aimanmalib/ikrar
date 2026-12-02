import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { DemoConfig, DemoParties, DemoStep } from '../chain/demo.js';
import type { IkrarCtx } from '../chain/ikrar.js';
import { createRunner } from '../server/run.js';

const dir = mkdtempSync(join(tmpdir(), 'ikrar-run-'));
const file = join(dir, 'demo.json');
writeFileSync(file, '{}', { mode: 0o600 });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const base: DemoConfig = {
  enabled: true, depositQor: '0.05', m1Bps: 3000, m2Bps: 2000, targetWh: 1000, readingWh: 1040, deadlineSeconds: 86400,
  gas: { create: 300000, step: 350000 }, windowBlocks: 60, perIpPerHour: 2, perDay: 3, floorQor: '2', keepRuns: 5,
  accounts: { homeowner: 0, installer: 1, meter: 2 }, funding: { homeownerQor: '8', installerQor: '0.3', meterQor: '0.3' },
};
const parties = { homeowner: { cosmos: 'qor1demo' } } as unknown as DemoParties;

function setup(over: Partial<DemoConfig> = {}, bal = 10_000_000n) {
  let clock = Date.UTC(2026, 11, 2, 15);
  const gates: (() => void)[] = [];
  let fail = false;
  const r = createRunner({
    cfg: () => ({ ...base, ...over }),
    ctx: {} as IkrarCtx,
    contract: () => '0x333d6dd1d4df71977235e646d073993f37e6a607',
    accountsFile: file,
    parties: async () => parties,
    balance: async () => bal,
    now: () => clock,
    run: async (_c, _a, _p, _cfg, onStep) => {
      onStep({ step: 'window', tx: 'W', block: 1 } as DemoStep);
      await new Promise<void>((res) => gates.push(res));
      if (fail) throw new Error('Ikrar would refuse: BadSignature\nstack');
      onStep({ step: 'create', tx: '0x1', block: 2 } as DemoStep, '9');
      return { jobId: '9', stage: 'Released' };
    },
  });
  return { r, release: async () => { gates.shift()?.(); await new Promise((x) => setTimeout(x, 5)); }, tick: (ms: number) => { clock += ms; }, failNext: () => { fail = true; } };
}

describe('run a job now', () => {
  it('a second visitor joins the run in progress instead of starting another', async () => {
    const { r, release } = setup();
    const a = await r.start('1.1.1.1');
    const b = await r.start('2.2.2.2');
    expect(a.ok && !a.joined).toBe(true);
    expect(b.ok && b.joined && b.run.id === (a.ok ? a.run.id : '')).toBe(true);
    await release();
    const done = r.get(a.ok ? a.run.id : '')!;
    expect(done.status).toBe('done');
    expect(done.jobId).toBe('9');
    expect(done.steps.map((s) => s.step)).toEqual(['window', 'create']);
    expect(r.status().today).toBe(1);
  });

  it('limits runs per client per hour and per UTC day', async () => {
    const { r, release, tick } = setup();
    for (const ip of ['1.1.1.1', '1.1.1.1']) { expect((await r.start(ip)).ok).toBe(true); await release(); }
    const third = await r.start('1.1.1.1');
    expect(third.ok === false && third.status === 429).toBe(true);
    tick(3_600_001);
    expect((await r.start('1.1.1.1')).ok).toBe(true);
    await release();
    const over = await r.start('3.3.3.3');
    expect(over.ok === false && over.status === 429 && /today/.test(over.error)).toBe(true);
    tick(24 * 3_600_000);
    expect((await r.start('3.3.3.3')).ok).toBe(true);
  });

  it('stops at the off switch and at the balance floor', async () => {
    const off = await setup({ enabled: false }).r.start('1.1.1.1');
    expect(off.ok === false && off.status === 503).toBe(true);
    const low = await setup({}, 2_000_000n).r.start('1.1.1.1');
    expect(low.ok === false && low.status === 503 && /low/.test(low.error)).toBe(true);
  });

  it('reports a failed run with the first line of the error only', async () => {
    const { r, release, failNext } = setup();
    failNext();
    const a = await r.start('1.1.1.1');
    await release();
    const run = r.get(a.ok ? a.run.id : '')!;
    expect(run.status).toBe('failed');
    expect(run.error).toBe('Ikrar would refuse: BadSignature');
    expect(run.finishedAt).toBeTruthy();
  });
});
