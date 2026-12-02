import { generatePqcKeypair, ML_DSA_87_SIGNATURE_LENGTH, pqcSign, pqcVerify } from '@qorechain/sdk';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  bytesToHex,
  decodeEventLog,
  decodeFunctionResult,
  encodeFunctionData,
  hexToBytes,
  keccak256,
  parseEther,
  type Abi,
  type Hex,
} from 'viem';
import type { Actor } from './actor.js';
import type { Role } from './accounts.js';
import { milestoneMessage, STAGES, type ActionName } from './message.js';
import { errorName, openWindow, sendEvm, type EvmCtx, type WindowRecord } from './window.js';

/**
 * Ikrar on the testnet: deploy once, run the jobs in config/jobs.json from the homeowner account (it sends every EVM
 * transaction; the installer and the meter only sign), and record refusals read with eth_call. Every transaction is
 * simulated first, so a call the contract would refuse stops here and costs nothing.
 */

export interface Artifact {
  abi: Abi;
  bytecode: Hex;
}

export function loadArtifact(root: string, path: string): Artifact {
  const j = JSON.parse(readFileSync(resolve(root, path), 'utf8')) as { abi: Abi; bytecode: { object: Hex } };
  return { abi: j.abi, bytecode: j.bytecode.object };
}

export interface JobConfig {
  label: string;
  about: string;
  depositQor: string;
  m1Bps: number;
  m2Bps: number;
  targetWh: number;
  deadlineSeconds: number;
  readingsWh: number[];
  stopAfter?: 'Install' | 'Commission';
}

export interface JobsConfig {
  contractArtifact: string;
  gas: { deploy: number; create: number; install: number; commission: number; reading: number; refund: number };
  jobs: JobConfig[];
}

export interface StepRecord {
  step: 'create' | ActionName | 'refund';
  signer?: Role;
  evm_tx: Hex;
  block: number;
  gasUsed: number;
  window_tx: string;
  nonce?: number;
  messageHash?: Hex;
  signatureHash?: Hex;
  cumulativeWh?: number;
  readAt?: number;
  paidWei?: string;
}

export interface JobRecord {
  label: string;
  about: string;
  id: string;
  depositWei: string;
  targetWh: number;
  deadline: number;
  windows: WindowRecord[];
  steps: StepRecord[];
  finalStage: string;
}

export interface ProbeRecord {
  case: string;
  what: string;
  method: 'eth_call';
  from: Hex;
  function: string;
  jobId?: string;
  reason: string;
  block: number;
  /** For a replay: the recorded transaction whose bytes were sent again. */
  replayOf?: Hex;
}

export interface Evidence {
  network: { nativeId: string; evmId: number; rest: string; evmRpc: string };
  accounts: Partial<Record<Role, { cosmos: string; evm: string }>>;
  keys: Partial<Record<Role, { tx: string; height: number; gasUsed: number }>>;
  transfers: { to: Role; amountQor: string; tx: string; height: number }[];
  contract?: { address: Hex; evm_tx: Hex; window_tx: string; block: number; gasUsed: number; codeHash: Hex };
  jobs: JobRecord[];
  probes: ProbeRecord[];
  /** One real installer signature already used on chain, kept whole so the page can replay it and watch it fail. */
  usedSignature?: { jobId: string; action: ActionName; signer: Role; nonce: number; signature: Hex };
}

export interface IkrarCtx extends EvmCtx {
  art: Artifact;
  jobs: JobsConfig;
}

export function signStep(actor: Actor, message: Hex): Hex {
  const bytes = hexToBytes(message);
  const sig = pqcSign(actor.pqc.secretKey, bytes);
  if (sig.length !== ML_DSA_87_SIGNATURE_LENGTH) throw new Error(`signature is ${sig.length} bytes`);
  if (!pqcVerify(actor.pqc.publicKey, bytes, sig)) throw new Error(`${actor.role}: signature does not verify against its own key`);
  return bytesToHex(sig);
}

/** A signature from a fresh ML-DSA-87 key nobody registered: what an attacker without the real key can make. */
export function forgedSignature(message: Hex): Hex {
  const kp = generatePqcKeypair();
  return bytesToHex(pqcSign(kp.secretKey, hexToBytes(message)));
}

async function read<T>(ctx: IkrarCtx, at: Hex, from: Hex, functionName: string, args: unknown[]): Promise<T> {
  const r = await ctx.evm.call({ from, to: at, data: encodeFunctionData({ abi: ctx.art.abi, functionName, args }) });
  if (!r.ok) throw new Error(`Ikrar.${functionName} reverted: ${errorName(ctx.art.abi, r.data)}`);
  return decodeFunctionResult({ abi: ctx.art.abi, functionName, data: r.data }) as T;
}

export interface JobView {
  homeowner: Hex;
  installer: Hex;
  meter: Hex;
  deposit: bigint;
  paid: bigint;
  refunded: bigint;
  deadline: bigint;
  targetWh: bigint;
  lastWh: bigint;
  lastReadAt: bigint;
  m1Bps: number;
  m2Bps: number;
  nonce: number;
  stage: number;
}

export const jobOf = (ctx: IkrarCtx, at: Hex, from: Hex, id: bigint) => read<JobView>(ctx, at, from, 'jobOf', [id]);

export async function deploy(ctx: IkrarCtx, ev: Evidence, homeowner: Actor): Promise<Hex> {
  if (ev.contract) {
    const code = await ctx.evm.code(ev.contract.address);
    if (code === '0x') throw new Error(`${ev.contract.address} is recorded as Ikrar but holds no code`);
    ctx.log(`Ikrar already at ${ev.contract.address}`);
    return ev.contract.address;
  }
  const gas = BigInt(ctx.jobs.gas.deploy);
  const w = await openWindow(ctx, homeowner, [{ gas }], []);
  const r = await sendEvm(ctx, homeowner, { data: ctx.art.bytecode, gas });
  if (!r.contractAddress) throw new Error(`deploy ${r.hash} has no contract address`);
  const code = await ctx.evm.code(r.contractAddress);
  if (code === '0x') throw new Error(`no code at ${r.contractAddress}`);
  ev.contract = { address: r.contractAddress, evm_tx: r.hash, window_tx: w.tx, block: Number(r.blockNumber), gasUsed: Number(r.gasUsed), codeHash: keccak256(code) };
  ctx.log(`deployed Ikrar at ${r.contractAddress}: ${r.hash}`);
  return r.contractAddress;
}

type Parties = Record<'homeowner' | 'installer' | 'meter', Actor>;

const SIGNER: Record<ActionName, keyof Parties> = { Install: 'installer', Commission: 'homeowner', Production: 'meter' };

/** Build, cross-check against the contract, and sign the message of one step. */
async function signedStep(ctx: IkrarCtx, at: Hex, p: Parties, id: bigint, action: ActionName, wh = 0n, readAt = 0n) {
  const job = await jobOf(ctx, at, p.homeowner.evm, id);
  const signer = p[SIGNER[action]];
  const local = milestoneMessage({ chainId: ctx.config.evmId, contract: at, jobId: id, action, signer: signer.evm, nonce: job.nonce, cumulativeWh: wh, readAt });
  const onChain = await read<Hex>(ctx, at, p.homeowner.evm, 'milestoneMessage', [id, { Install: 1, Commission: 2, Production: 3 }[action], wh, readAt]);
  if (onChain.toLowerCase() !== local.toLowerCase()) throw new Error('Ikrar.milestoneMessage differs from the message built here; nothing was signed');
  return { signer, nonce: job.nonce, message: local, signature: signStep(signer, local) };
}

async function simulateAndSend(ctx: IkrarCtx, at: Hex, from: Actor, data: Hex, gas: bigint, value = 0n) {
  const sim = await ctx.evm.call({ from: from.evm, to: at, data, ...(value ? { value } : {}) } );
  if (!sim.ok) throw new Error(`Ikrar would refuse: ${errorName(ctx.art.abi, sim.data)}`);
  return sendEvm(ctx, from, { to: at, data, gas, value });
}

function eventArgs(ctx: IkrarCtx, at: Hex, logs: { address: Hex; topics: Hex[]; data: Hex }[], name: string): Record<string, unknown> | undefined {
  for (const l of logs) {
    if (l.address.toLowerCase() !== at.toLowerCase()) continue;
    const e = decodeEventLog({ abi: ctx.art.abi, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
    if (e.eventName === name) return e.args as unknown as Record<string, unknown>;
  }
  return undefined;
}

async function waitForChainTime(ctx: IkrarCtx, after: bigint): Promise<void> {
  for (;;) {
    const t = await ctx.evm.timestamp();
    if (t > after) return;
    ctx.log(`waiting for the chain clock: ${after - t + 1n} s to the deadline`);
    await new Promise((r) => setTimeout(r, Math.min(30, Number(after - t) + 2) * 1000));
  }
}

/** Run one configured job end to end, through windows scoped to the Ikrar contract alone. */
export async function runJob(ctx: IkrarCtx, ev: Evidence, at: Hex, p: Parties, cfg: JobConfig): Promise<JobRecord> {
  if (ev.jobs.some((j) => j.label === cfg.label)) throw new Error(`job ${cfg.label} is already recorded`);
  const g = ctx.jobs.gas;
  const deposit = parseEther(cfg.depositQor);
  const actions: ActionName[] = cfg.stopAfter === 'Install' ? ['Install'] : cfg.stopAfter === 'Commission' ? ['Install', 'Commission'] : ['Install', 'Commission'];
  const calls = [{ gas: BigInt(g.create), value: deposit }, ...actions.map((a) => ({ gas: BigInt(a === 'Install' ? g.install : g.commission) })), ...cfg.readingsWh.map(() => ({ gas: BigInt(g.reading) }))];

  const now = await ctx.evm.timestamp();
  const deadline = now + BigInt(cfg.deadlineSeconds);
  const createData = encodeFunctionData({ abi: ctx.art.abi, functionName: 'createJob', args: [p.installer.evm, p.meter.evm, BigInt(cfg.targetWh), deadline, cfg.m1Bps, cfg.m2Bps] });
  const sim = await ctx.evm.call({ from: p.homeowner.evm, to: at, data: createData, value: deposit });
  if (!sim.ok) throw new Error(`createJob would be refused: ${errorName(ctx.art.abi, sim.data)}`);

  const w = await openWindow(ctx, p.homeowner, calls, [at]);
  const rec: JobRecord = { label: cfg.label, about: cfg.about, id: '', depositWei: deposit.toString(), targetWh: cfg.targetWh, deadline: Number(deadline), windows: [w], steps: [], finalStage: '' };
  ev.jobs.push(rec);

  const c = await sendEvm(ctx, p.homeowner, { to: at, data: createData, gas: BigInt(g.create), value: deposit });
  const created = eventArgs(ctx, at, c.logs, 'JobCreated');
  if (!created) throw new Error(`createJob ${c.hash} emitted no JobCreated`);
  const id = created.id as bigint;
  rec.id = id.toString();
  rec.steps.push({ step: 'create', signer: 'homeowner', evm_tx: c.hash, block: Number(c.blockNumber), gasUsed: Number(c.gasUsed), window_tx: w.tx });
  ctx.log(`${cfg.label}: job ${id} created with ${cfg.depositQor} QOR: ${c.hash}`);

  for (const action of actions) {
    const s = await signedStep(ctx, at, p, id, action);
    const fn = action === 'Install' ? 'confirmInstalled' : 'confirmCommissioned';
    const r = await simulateAndSend(ctx, at, p.homeowner, encodeFunctionData({ abi: ctx.art.abi, functionName: fn, args: [id, s.signature] }), BigInt(action === 'Install' ? g.install : g.commission));
    const ea = eventArgs(ctx, at, r.logs, action === 'Install' ? 'Installed' : 'Commissioned');
    rec.steps.push({ step: action, signer: s.signer.role, evm_tx: r.hash, block: Number(r.blockNumber), gasUsed: Number(r.gasUsed), window_tx: w.tx, nonce: s.nonce, messageHash: keccak256(s.message), signatureHash: keccak256(s.signature), paidWei: String(ea?.paid ?? '') });
    if (action === 'Install' && cfg.label === 'open') ev.usedSignature = { jobId: id.toString(), action, signer: 'installer', nonce: s.nonce, signature: s.signature };
    ctx.log(`${cfg.label}: ${action} signed by ${s.signer.role} (ML-DSA-87, ${hexToBytes(s.signature).length} bytes): ${r.hash}`);
  }

  for (const wh of cfg.readingsWh) {
    const readAt = await ctx.evm.timestamp();
    const s = await signedStep(ctx, at, p, id, 'Production', BigInt(wh), readAt);
    const data = encodeFunctionData({ abi: ctx.art.abi, functionName: 'reportProduction', args: [id, BigInt(wh), readAt, s.signature] });
    const r = await simulateAndSend(ctx, at, p.homeowner, data, BigInt(g.reading));
    const rel = eventArgs(ctx, at, r.logs, 'Released');
    rec.steps.push({ step: 'Production', signer: 'meter', evm_tx: r.hash, block: Number(r.blockNumber), gasUsed: Number(r.gasUsed), window_tx: w.tx, nonce: s.nonce, messageHash: keccak256(s.message), signatureHash: keccak256(s.signature), cumulativeWh: wh, readAt: Number(readAt), ...(rel ? { paidWei: String(rel.paid) } : {}) });
    ctx.log(`${cfg.label}: meter reading ${wh} Wh${rel ? ' reached the target, rest released' : ''}: ${r.hash}`);
  }

  if (cfg.stopAfter) {
    await waitForChainTime(ctx, deadline);
    const gas = BigInt(g.refund);
    const w2 = await openWindow(ctx, p.homeowner, [{ gas }], [at]);
    rec.windows.push(w2);
    const r = await simulateAndSend(ctx, at, p.homeowner, encodeFunctionData({ abi: ctx.art.abi, functionName: 'refund', args: [id] }), gas);
    const ea = eventArgs(ctx, at, r.logs, 'Refunded');
    rec.steps.push({ step: 'refund', evm_tx: r.hash, block: Number(r.blockNumber), gasUsed: Number(r.gasUsed), window_tx: w2.tx, paidWei: String(ea?.amount ?? '') });
    ctx.log(`${cfg.label}: deadline passed, refunded: ${r.hash}`);
  }

  const final = await jobOf(ctx, at, p.homeowner.evm, id);
  rec.finalStage = STAGES[final.stage] ?? String(final.stage);
  return rec;
}

/** One refusal read with eth_call of raw calldata (a recorded transaction's own bytes). */
export async function probeData(ctx: IkrarCtx, at: Hex, from: Hex, data: Hex, want: string): Promise<{ reason: string; block: number }> {
  const block = Number(await ctx.evm.blockNumber());
  const r = await ctx.evm.call({ from, to: at, data });
  if (r.ok) throw new Error(`Ikrar accepted a replay that should be refused with ${want}`);
  const reason = errorName(ctx.art.abi, r.data);
  if (reason !== want) throw new Error(`the replay reverted with ${reason}, not ${want}`);
  return { reason, block };
}

/** One refusal read with eth_call. Anything other than the wanted error throws. */
export async function probe(ctx: IkrarCtx, at: Hex, from: Hex, fn: string, args: unknown[], want: string, value = 0n): Promise<{ reason: string; block: number }> {
  const block = Number(await ctx.evm.blockNumber());
  const r = await ctx.evm.call({ from, to: at, data: encodeFunctionData({ abi: ctx.art.abi, functionName: fn, args }), ...(value ? { value } : {}) });
  if (r.ok) throw new Error(`Ikrar accepted ${fn} that should be refused with ${want}`);
  const reason = errorName(ctx.art.abi, r.data);
  if (reason !== want) throw new Error(`${fn} reverted with ${reason}, not ${want}`);
  return { reason, block };
}

export const LIVE_CASES = ['forged', 'replay', 'replay-reading', 'replay-m1', 'keyless-party', 'early-refund'] as const;
export const ALL_CASES = ['forged', 'replay', 'replay-reading', 'replay-m1', 'wrong-signer', 'keyless-party', 'early-refund'] as const;
export type CaseName = (typeof ALL_CASES)[number];

const WHAT: Record<CaseName, string> = {
  forged: "a meter reading signed with an ML-DSA-87 key that is not the meter's registered key",
  replay: "the installer's real M1 signature, already used on chain, sent again as a meter reading",
  'wrong-signer': "a meter reading signed by the homeowner's registered key instead of the meter's",
  'keyless-party': 'a new job naming an installer account with no registered ML-DSA-87 key',
  'early-refund': 'closing the open job before its deadline',
  'replay-reading': "the exact bytes of the meter's real 1,200 Wh reading transaction on job 2, sent again",
  'replay-m1': "the exact bytes of the installer's real M1 transaction on job 0, sent again",
};

/** The calldata of a recorded transaction, read back from the chain once and kept. */
const inputs = new Map<string, Hex>();
async function recordedInput(ctx: IkrarCtx, hash: string): Promise<Hex> {
  let d = inputs.get(hash);
  if (!d) {
    d = await ctx.evm.txInput(hash as Hex);
    inputs.set(hash, d);
  }
  return d;
}

function recordedStep(ev: Evidence, label: string, step: StepRecord['step']): StepRecord {
  const s = ev.jobs.find((j) => j.label === label)?.steps.find((x) => x.step === step);
  if (!s) throw new Error(`no recorded ${step} on the ${label} job`);
  return s;
}

/**
 * Run one refusal against the open job with eth_call, from the homeowner's address. Needs no key except for
 * `wrong-signer`, which signs with the homeowner's real key and so runs only from the setup.
 */
export async function checkCase(ctx: IkrarCtx, ev: Evidence, at: Hex, kase: CaseName, homeowner?: Actor): Promise<ProbeRecord> {
  const open = ev.jobs.find((j) => j.label === 'open');
  const acc = ev.accounts;
  if (!open || !ev.usedSignature || !acc.homeowner || !acc.meter || !acc.keyless) throw new Error('the open job is not recorded yet');
  const from = acc.homeowner.evm as Hex;
  const id = BigInt(open.id);
  const job = await jobOf(ctx, at, from, id);
  const wh = job.lastWh + 100n;
  const readAt = await ctx.evm.timestamp();
  const msg = milestoneMessage({ chainId: ctx.config.evmId, contract: at, jobId: id, action: 'Production', signer: acc.meter.evm as Hex, nonce: job.nonce, cumulativeWh: wh, readAt });
  let fn: string;
  let args: unknown[];
  let want: string;
  let value = 0n;
  switch (kase) {
    case 'forged':
      [fn, args, want] = ['reportProduction', [id, wh, readAt, forgedSignature(msg)], 'BadSignature'];
      break;
    case 'replay':
      [fn, args, want] = ['reportProduction', [id, wh, readAt, ev.usedSignature.signature], 'BadSignature'];
      break;
    case 'wrong-signer':
      if (!homeowner) throw new Error('wrong-signer needs the homeowner key; it runs from the setup only');
      [fn, args, want] = ['reportProduction', [id, wh, readAt, signStep(homeowner, msg)], 'BadSignature'];
      break;
    case 'keyless-party':
      [fn, args, want, value] = ['createJob', [acc.keyless.evm, acc.meter.evm, 5000n, readAt + 86_400n, 3000, 2000], 'NotQuantumReady', parseEther('0.1')];
      break;
    case 'early-refund':
      [fn, args, want] = ['refund', [id], 'NotPastDeadline'];
      break;
    case 'replay-reading':
    case 'replay-m1': {
      const step = kase === 'replay-m1' ? recordedStep(ev, 'release', 'Install') : recordedStep(ev, 'open', 'Production');
      const data = await recordedInput(ctx, step.evm_tx);
      want = kase === 'replay-m1' ? 'WrongStage' : 'BadReading';
      const r = await probeData(ctx, at, from, data, want);
      const jobId = kase === 'replay-m1' ? ev.jobs.find((j) => j.label === 'release')!.id : open.id;
      return { case: kase, what: WHAT[kase], method: 'eth_call', from, function: kase === 'replay-m1' ? 'confirmInstalled' : 'reportProduction', jobId, reason: r.reason, block: r.block, replayOf: step.evm_tx };
    }
  }
  const r = await probe(ctx, at, from, fn, args, want, value);
  return { case: kase, what: WHAT[kase], method: 'eth_call', from, function: fn, jobId: open.id, reason: r.reason, block: r.block };
}

/** Record every refusal once, for the README and the page. */
export async function recordProbes(ctx: IkrarCtx, ev: Evidence, at: Hex, homeowner: Actor): Promise<void> {
  ev.probes = [];
  for (const kase of ALL_CASES) {
    const rec = await checkCase(ctx, ev, at, kase, homeowner);
    ev.probes.push(rec);
    ctx.log(`${kase}: refused with ${rec.reason} (eth_call at block ${rec.block})`);
  }
}

export interface WindowRefusal {
  case: 'other-target' | 'over-value-cap';
  what: string;
  window: WindowRecord;
  to: Hex;
  valueWei: string;
  refusedBy: 'chain';
  error: string;
}

/**
 * Show that the chain, not Ikrar, enforces the scoped window: open a window for one small call to Ikrar, then try
 * (1) a plain QOR transfer to another address and (2) a call to Ikrar that moves more than the window's value cap.
 * Both must be refused by the node before they reach any contract. Nothing is spent but the window's own fee.
 */
export async function windowRefusals(ctx: IkrarCtx, ev: Evidence & { windowRefusals?: WindowRefusal[] }, at: Hex, p: Parties & { keyless: Actor }): Promise<void> {
  const gas = BigInt(ctx.jobs.gas.refund);
  const w = await openWindow(ctx, p.homeowner, [{ gas }], [at]);
  const tries: { kase: WindowRefusal['case']; what: string; to: Hex; value: bigint; data: Hex }[] = [
    { kase: 'other-target', what: 'a plain 0.01 QOR transfer to an address outside the window scope', to: p.keyless.evm, value: parseEther('0.01'), data: '0x' },
    {
      kase: 'over-value-cap',
      what: 'a createJob call to Ikrar with a 1 QOR deposit, above the window value cap',
      to: at,
      value: parseEther('1'),
      data: encodeFunctionData({ abi: ctx.art.abi, functionName: 'createJob', args: [p.installer.evm, p.meter.evm, 5000n, (await ctx.evm.timestamp()) + 86_400n, 3000, 2000] }),
    },
  ];
  const out: WindowRefusal[] = [];
  for (const t of tries) {
    try {
      const r = await sendEvm(ctx, p.homeowner, { to: t.to, data: t.data, value: t.value, gas });
      throw new Error(`the chain accepted ${t.kase}: ${r.hash}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.startsWith('the chain accepted')) throw e;
      const line = (msg.split('\n').find((l) => /details|window|refus|not allowed|exceed|target/i.test(l)) ?? msg.split('\n')[0]!).trim();
      out.push({ case: t.kase, what: t.what, window: w, to: t.to, valueWei: t.value.toString(), refusedBy: 'chain', error: line.slice(0, 300) });
      ctx.log(`${t.kase}: refused by the chain: ${line.slice(0, 200)}`);
    }
  }
  ev.windowRefusals = out;
}
