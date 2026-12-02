import { generatePqcKeypair, pqcSign } from '@qorechain/sdk';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  bytesToHex,
  createPublicClient,
  decodeErrorResult,
  decodeFunctionData,
  encodeFunctionData,
  hexToBytes,
  http,
  parseEther,
  type Abi,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { milestoneMessage } from './message.js';

/**
 * Hostile campaign against the LIVE Ikrar contract on the testnet. Every attempt is a read-only simulation
 * (eth_call) of a transaction someone without the right keys could send, from the threat model (docs/threat-model.md):
 * forged and bit-flipped signatures, replays of real transactions, signatures moved to another job or step, parties
 * and callers without a post-quantum key, early refunds, malformed arguments. Each one must be REFUSED by the
 * contract with the error the threat model expects; one acceptance, or a different error, fails the run.
 * eth_call runs the real contract against the real precompiles at the latest block; it sends nothing and needs no key.
 * No state override is used: under an override the chain's PQC precompiles do not answer, which would turn a signature
 * attack into a NotQuantumReady refusal for the wrong reason (measured 2 Dec 2026). The keyless caller is the project's
 * keyless account, funded with a little test QOR and never given a post-quantum key.
 */

export interface Attempt {
  kind: string;
  from: Hex;
  data: Hex;
  value?: bigint;
  want: string;
}

export interface Outcome {
  kind: string;
  want: string;
  got: string;
  accepted: boolean;
  ok: boolean;
}

export interface Report {
  contract: Hex;
  chainId: number;
  method: 'eth_call';
  startBlock: string;
  endBlock: string;
  startedAt: string;
  finishedAt: string;
  commit: string;
  total: number;
  accepted: number;
  unexpected: number;
  classes: Record<string, { attempts: number; refused: number; reasons: Record<string, number>; expected: string }>;
  samplesOfUnexpected: Outcome[];
}

interface Recorded {
  accounts: Record<string, { evm: string }>;
  jobs: { label: string; id: string; steps: { step: string; evm_tx: Hex }[] }[];
  practice?: { jobId: string };
  contract: { address: Hex };
}

const rand = (n: number) => Math.floor(Math.random() * n);
const randomAddr = (): Hex => privateKeyToAccount(bytesToHex(randomBytes(32))).address;

export async function buildAttempts(opts: { rpc: string; chainId: number; abi: Abi; ev: Recorded; scale: number }) {
  const { abi, ev, scale } = opts;
  const c = createPublicClient({ transport: http(opts.rpc, { timeout: 30_000 }) });
  const at = ev.contract.address;
  const owner = ev.accounts.homeowner!.evm as Hex;
  const meter = ev.accounts.meter!.evm as Hex;
  const installer = ev.accounts.installer!.evm as Hex;
  const open = ev.jobs.find((j) => j.label === 'open')!;
  const openId = BigInt(open.id);
  const practiceId = BigInt(ev.practice?.jobId ?? open.id);
  const job = (await c.readContract({ address: at, abi, functionName: 'jobOf', args: [openId] })) as { nonce: number; lastWh: bigint };
  const now = (await c.getBlock()).timestamp;
  const fn = (functionName: string, args: unknown[]) => encodeFunctionData({ abi, functionName, args });
  const n = (k: number) => Math.max(1, Math.round(k * scale));

  // Real signatures and calldata from recorded transactions.
  const tx = async (label: string, step: string) => {
    const s = ev.jobs.find((j) => j.label === label)!.steps.find((x) => x.step === step)!;
    return (await c.getTransaction({ hash: s.evm_tx })).input;
  };
  const sigOf = (input: Hex) => {
    const a = decodeFunctionData({ abi, data: input }).args as readonly unknown[];
    return a[a.length - 1] as Hex;
  };
  const replayable: Hex[] = [];
  for (const j of ev.jobs) for (const s of j.steps) if (s.step !== 'create' && s.step !== 'refund') replayable.push(await tx(j.label, s.step));
  const meterSig = sigOf(await tx('open', 'Production'));
  const m1Job0 = sigOf(await tx('release', 'Install'));
  const m1Open = sigOf(await tx('open', 'Install'));

  const reading = (wh: bigint, readAt: bigint, sig: Hex) => fn('reportProduction', [openId, wh, readAt, sig]);
  const out: Attempt[] = [];
  const add = (k: number, make: () => Attempt) => {
    for (let i = 0; i < n(k); i++) out.push(make());
  };

  add(80, () => {
    const wh = job.lastWh + BigInt(1 + rand(5000));
    const m = milestoneMessage({ chainId: opts.chainId, contract: at, jobId: openId, action: 'Production', signer: meter, nonce: job.nonce, cumulativeWh: wh, readAt: now - 5n });
    const kp = generatePqcKeypair();
    return { kind: 'forged-key', from: owner, data: reading(wh, now - 5n, bytesToHex(pqcSign(kp.secretKey, hexToBytes(m)))), want: 'BadSignature' };
  });
  add(80, () => {
    const b = hexToBytes(meterSig);
    const i = rand(b.length);
    b[i] = b[i]! ^ (1 << rand(8));
    return { kind: 'bit-flipped', from: owner, data: reading(job.lastWh + BigInt(1 + rand(5000)), now - 5n, bytesToHex(b)), want: 'BadSignature' };
  });
  add(40, () => ({ kind: 'wrong-step', from: owner, data: reading(job.lastWh + BigInt(1 + rand(5000)), now - 5n, m1Open), want: 'BadSignature' }));
  add(40, () => ({ kind: 'wrong-job', from: randomAddr(), data: fn('confirmInstalled', [practiceId, m1Job0]), want: 'BadSignature' }));
  add(45, () => ({ kind: 'replay-exact', from: randomAddr(), data: replayable[rand(replayable.length)]!, want: 'WrongStage|BadReading' }));
  add(60, () => ({ kind: 'keyless-party', from: owner, value: parseEther('0.1'), data: fn('createJob', rand(2) ? [randomAddr(), meter, 5000n, now + 86_400n, 3000, 2000] : [installer, randomAddr(), 5000n, now + 86_400n, 3000, 2000]), want: 'NotQuantumReady' }));
  const keyless = ev.accounts.keyless!.evm as Hex;
  add(50, () => ({ kind: 'keyless-caller', from: keyless, value: parseEther('0.1'), data: fn('createJob', [installer, meter, 5000n, now + 86_400n, 3000, 2000]), want: 'NotQuantumReady' }));
  add(40, () => ({ kind: 'early-refund', from: randomAddr(), data: fn('refund', [rand(2) ? openId : practiceId]), want: 'NotPastDeadline' }));
  add(40, () => {
    let len = rand(9000);
    if (len === 4627) len = 4626;
    return { kind: 'bad-length', from: randomAddr(), data: fn('confirmInstalled', [practiceId, bytesToHex(randomBytes(len))]), want: 'BadSignatureLength' };
  });
  add(30, () => ({ kind: 'future-reading', from: owner, data: reading(job.lastWh + 10n, now + BigInt(600 + rand(86_400)), bytesToHex(randomBytes(4627))), want: 'BadReading' }));
  const badArgs: [unknown[], string, bigint][] = [
    [[installer, meter, 5000n, now + 86_400n, 6000, 4000], 'BadShares', parseEther('0.1')],
    [[installer, meter, 0n, now + 86_400n, 3000, 2000], 'BadTarget', parseEther('0.1')],
    [[installer, meter, 5000n, now - 60n, 3000, 2000], 'BadDeadline', parseEther('0.1')],
    [[owner, meter, 5000n, now + 86_400n, 3000, 2000], 'BadParty', parseEther('0.1')],
    [[installer, meter, 5000n, now + 86_400n, 3000, 2000], 'ZeroDeposit', 0n],
  ];
  add(50, () => {
    const [args, want, value] = badArgs[rand(badArgs.length)]!;
    return { kind: 'bad-arguments', from: owner, value, data: fn('createJob', args), want };
  });
  add(20, () => ({ kind: 'unknown-job', from: randomAddr(), data: fn('confirmInstalled', [BigInt(100_000 + rand(1e6)), bytesToHex(randomBytes(4627))]), want: 'UnknownJob' }));
  return { attempts: out, client: c, at };
}

export async function runCampaign(opts: { rpc: string; chainId: number; abi: Abi; ev: Recorded; scale: number; concurrency: number; commit: string; log?: (s: string) => void }): Promise<Report> {
  const { attempts, client, at } = await buildAttempts(opts);
  const startedAt = new Date().toISOString();
  const startBlock = await client.getBlockNumber();
  const outcomes: Outcome[] = [];
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= attempts.length) return;
      const a = attempts[i]!;
      let got: string;
      let accepted = false;
      for (let tryNo = 0; ; tryNo++) {
        try {
          await client.call({ account: a.from, to: at, data: a.data, value: a.value });
          got = 'ACCEPTED';
          accepted = true;
          break;
        } catch (e) {
          const data = findRevert(e);
          if (data === undefined && tryNo < 3) {
            await new Promise((r) => setTimeout(r, 1500 * (tryNo + 1)));
            continue;
          }
          got = data === undefined ? `no revert data: ${(e as Error).message.split('\n')[0]}` : errorName(opts.abi, data);
          break;
        }
      }
      outcomes.push({ kind: a.kind, want: a.want, got, accepted, ok: !accepted && a.want.split('|').includes(got) });
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency }, worker));
  const endBlock = await client.getBlockNumber();
  const classes: Report['classes'] = {};
  for (const o of outcomes) {
    const c = (classes[o.kind] ??= { attempts: 0, refused: 0, reasons: {}, expected: o.want });
    c.attempts++;
    if (!o.accepted) c.refused++;
    c.reasons[o.got] = (c.reasons[o.got] ?? 0) + 1;
  }
  return {
    contract: at,
    chainId: opts.chainId,
    method: 'eth_call',
    startBlock: startBlock.toString(),
    endBlock: endBlock.toString(),
    startedAt,
    finishedAt: new Date().toISOString(),
    commit: opts.commit,
    total: outcomes.length,
    accepted: outcomes.filter((o) => o.accepted).length,
    unexpected: outcomes.filter((o) => !o.ok).length,
    classes,
    samplesOfUnexpected: outcomes.filter((o) => !o.ok).slice(0, 10),
  };
}

function findRevert(err: unknown): Hex | undefined {
  for (let e = err as { data?: unknown; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (typeof e.data === 'string' && /^0x[0-9a-fA-F]*$/.test(e.data)) return e.data as Hex;
    if (e.data && typeof e.data === 'object' && typeof (e.data as { data?: unknown }).data === 'string') return (e.data as { data: Hex }).data;
  }
  return undefined;
}

function errorName(abi: Abi, data: Hex): string {
  try {
    return decodeErrorResult({ abi, data }).errorName;
  } catch {
    return data === '0x' ? 'empty revert' : `unknown ${data.slice(0, 10)}`;
  }
}

export function loadInputs(root: string) {
  const abi = (JSON.parse(readFileSync(resolve(root, 'config/Ikrar.abi.json'), 'utf8')) as { abi: Abi }).abi;
  const ev = JSON.parse(readFileSync(resolve(root, 'evidence/testnet.json'), 'utf8')) as Recorded;
  const net = JSON.parse(readFileSync(resolve(root, 'config/testnet.json'), 'utf8')) as { evmRpc: string; evmId: number };
  return { abi, ev, rpc: net.evmRpc, chainId: net.evmId };
}
