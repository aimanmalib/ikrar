import { deriveUnifiedAccount, resolveSignBytesVersion } from '@qorechain/sdk';
import { encodeFunctionData, keccak256, parseEther, type Hex } from 'viem';
import { readMnemonic } from './accounts.js';
import type { TestnetConfig } from './config.js';
import { actorFrom, type Actor } from './actor.js';
import { jobOf, signStep, type IkrarCtx } from './ikrar.js';
import { milestoneMessage, STAGES, type ActionName } from './message.js';
import { errorName, openWindow, sendEvm } from './window.js';

/**
 * "Run a job now": one small Ikrar job end to end, from the demo accounts (their own phrase, never the project's).
 * One window scoped to Ikrar for exactly the four calls, then deposit, M1 signed by the demo installer, M2 by the demo
 * homeowner, and a meter reading at the target signed by the demo meter, which releases the rest. Every call is
 * simulated before it is sent; `onStep` reports each transaction as it lands.
 */

export interface DemoConfig {
  enabled: boolean;
  depositQor: string;
  m1Bps: number;
  m2Bps: number;
  targetWh: number;
  readingWh: number;
  deadlineSeconds: number;
  gas: { create: number; step: number };
  /** Blocks the run's window stays open: long enough for four calls, short so the next run need not wait. */
  windowBlocks: number;
  perIpPerHour: number;
  perDay: number;
  floorQor: string;
  keepRuns: number;
  accounts: Record<'homeowner' | 'installer' | 'meter', number>;
  funding: Record<'homeownerQor' | 'installerQor' | 'meterQor', string>;
}

export type DemoStepName = 'window' | 'create' | 'Install' | 'Commission' | 'Production';
export const DEMO_STEPS: DemoStepName[] = ['window', 'create', 'Install', 'Commission', 'Production'];

export interface DemoStep {
  step: DemoStepName;
  tx: string;
  /** EVM steps: block; window: Native height. */
  block: number;
  signer?: 'homeowner' | 'installer' | 'meter';
  signatureBytes?: number;
  messageHash?: Hex;
  paidWei?: string;
  window?: { maxTxs: number; maxValueUqor: string; allowedTargets: string[]; blocks: number };
}

export type DemoParties = Record<'homeowner' | 'installer' | 'meter', Actor>;

const SIGNER: Record<ActionName, keyof DemoParties> = { Install: 'installer', Commission: 'homeowner', Production: 'meter' };
const FN: Record<ActionName, string> = { Install: 'confirmInstalled', Commission: 'confirmCommissioned', Production: 'reportProduction' };

async function simulate(ctx: IkrarCtx, at: Hex, from: Hex, data: Hex, value = 0n): Promise<void> {
  const r = await ctx.evm.call({ from, to: at, data, ...(value ? { value } : {}) });
  if (!r.ok) throw new Error(`Ikrar would refuse: ${errorName(ctx.art.abi, r.data)}`);
}

function paid(ctx: IkrarCtx, at: Hex, logs: { address: Hex; topics: Hex[]; data: Hex }[]): string | undefined {
  // Installed / Commissioned / Released all carry the amount paid as their first non-indexed field.
  for (const l of logs) {
    if (l.address.toLowerCase() !== at.toLowerCase() || l.data.length < 66) continue;
    const topic = l.topics[0];
    const names = ['Installed(uint256,uint256,uint32)', 'Commissioned(uint256,uint256,uint32)', 'Released(uint256,uint256)'];
    if (names.some((n) => keccak256(new TextEncoder().encode(n)) === topic)) return BigInt(l.data.slice(0, 66)).toString();
  }
  return undefined;
}

export async function runDemo(ctx: IkrarCtx, at: Hex, p: DemoParties, cfg: DemoConfig, onStep: (s: DemoStep, jobId?: string) => void): Promise<{ jobId: string; stage: string }> {
  const deposit = parseEther(cfg.depositQor);
  const gc = BigInt(cfg.gas.create);
  const gs = BigInt(cfg.gas.step);
  const now = await ctx.evm.timestamp();
  const createData = encodeFunctionData({
    abi: ctx.art.abi,
    functionName: 'createJob',
    args: [p.installer.evm, p.meter.evm, BigInt(cfg.targetWh), now + BigInt(cfg.deadlineSeconds), cfg.m1Bps, cfg.m2Bps],
  });
  await simulate(ctx, at, p.homeowner.evm, createData, deposit);

  const w = await openWindow(ctx, p.homeowner, [{ gas: gc, value: deposit }, { gas: gs }, { gas: gs }, { gas: gs }], [at], cfg.windowBlocks);
  onStep({ step: 'window', tx: w.tx, block: w.height, signer: 'homeowner', window: { maxTxs: w.maxTxs, maxValueUqor: w.maxValueUqor, allowedTargets: w.allowedTargets, blocks: w.blocks } });

  const c = await sendEvm(ctx, p.homeowner, { to: at, data: createData, gas: gc, value: deposit });
  const created = c.logs.find((l) => l.address.toLowerCase() === at.toLowerCase() && l.topics.length > 1);
  if (!created) throw new Error(`createJob ${c.hash} emitted no JobCreated`);
  const id = BigInt(created.topics[1]!);
  onStep({ step: 'create', tx: c.hash, block: Number(c.blockNumber), signer: 'homeowner' }, id.toString());

  for (const action of ['Install', 'Commission', 'Production'] as ActionName[]) {
    const job = await jobOf(ctx, at, p.homeowner.evm, id);
    const signer = p[SIGNER[action]];
    const wh = action === 'Production' ? BigInt(cfg.readingWh) : 0n;
    const readAt = action === 'Production' ? await ctx.evm.timestamp() : 0n;
    const msg = milestoneMessage({ chainId: ctx.config.evmId, contract: at, jobId: id, action, signer: signer.evm, nonce: job.nonce, cumulativeWh: wh, readAt });
    const sig = signStep(signer, msg);
    const args = action === 'Production' ? [id, wh, readAt, sig] : [id, sig];
    const data = encodeFunctionData({ abi: ctx.art.abi, functionName: FN[action], args });
    await simulate(ctx, at, p.homeowner.evm, data);
    const r = await sendEvm(ctx, p.homeowner, { to: at, data, gas: gs });
    onStep({ step: action, tx: r.hash, block: Number(r.blockNumber), signer: SIGNER[action], signatureBytes: (sig.length - 2) / 2, messageHash: keccak256(msg), paidWei: paid(ctx, at, r.logs) }, id.toString());
  }
  const final = await jobOf(ctx, at, p.homeowner.evm, id);
  return { jobId: id.toString(), stage: STAGES[final.stage] ?? String(final.stage) };
}

/** The demo accounts, from their own phrase file (mode 600), so the server never holds a project key. */
export async function demoParties(file: string, cfg: DemoConfig, net: TestnetConfig): Promise<DemoParties> {
  const m = readMnemonic(file);
  const version = await resolveSignBytesVersion({ chainId: net.nativeId, rest: net.rest });
  const out = {} as DemoParties;
  for (const r of ['homeowner', 'installer', 'meter'] as const) out[r] = actorFrom(r, await deriveUnifiedAccount(m, cfg.accounts[r]), net.nativeId, version);
  return out;
}
