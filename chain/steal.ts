import {
  MSG_SEND_TYPE_URL,
  buildRegisterPqcKeyMsg,
  generatePqcKeypair,
  openEvmWindowMsg,
  qorechainRegistry,
  signClassicalEth,
  signProofOfPossession,
} from '@qorechain/sdk';
import { readFileSync, statSync } from 'node:fs';
import { encodeFunctionData, parseEther, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { feeFor, type GasKind } from './actor.js';
import { jobOf, type IkrarCtx } from './ikrar.js';
import { STAGES } from './message.js';

/**
 * "Steal the deposit with the homeowner's classical key": a Q-Day drill. The practice account is the homeowner of an
 * open Ikrar job and holds a registered ML-DSA-87 key and some test QOR. The server holds ONLY its secp256k1 key, the
 * one a quantum attacker could recover from a public key. With it, the drill tries to take the QOR, open an unscoped
 * EVM window, close the job early through the EVM lane, and replace the account's post-quantum key so the thief could
 * sign milestones. It records whatever the chain answers and the account's state before and after. Every attempt is
 * refused before a block, so a press costs nothing.
 */

export interface ClassicalKeyFile {
  version: 1;
  /** 0x-prefixed secp256k1 private key of the practice account. Nothing else. */
  privateKey: string;
  /** 0x-prefixed 33-byte compressed public key. */
  publicKey: string;
  cosmos: string;
  /** The open Ikrar job this account is the homeowner of. */
  jobId: string;
}

export function readClassicalKey(path: string): ClassicalKeyFile {
  const mode = statSync(path).mode & 0o777;
  if ((mode & 0o077) !== 0) throw new Error(`classical key file mode is ${mode.toString(8)}; it must be 600`);
  let k: Partial<ClassicalKeyFile>;
  try {
    k = JSON.parse(readFileSync(path, 'utf8')) as Partial<ClassicalKeyFile>;
  } catch {
    throw new Error('classical key file is not JSON');
  }
  if (k.version !== 1 || !/^0x[0-9a-fA-F]{64}$/.test(k.privateKey ?? '') || !/^0x[0-9a-fA-F]{66}$/.test(k.publicKey ?? '') || !k.cosmos || !k.jobId)
    throw new Error('classical key file has an unknown shape');
  return k as ClassicalKeyFile;
}

export type StealAction = 'bank-send' | 'window-open' | 'evm-refund' | 'pq-key-replace';
export const STEAL_ACTIONS: StealAction[] = ['bank-send', 'window-open', 'evm-refund', 'pq-key-replace'];

export interface StealAttempt {
  action: StealAction;
  lane: 'native' | 'evm';
  accepted: boolean;
  /** The chain's own words. */
  answer: string;
}

export interface StealState {
  balanceUqor: string;
  sequence: string;
  evmNonce: number;
  windowLive: boolean;
  keyRegistered: boolean;
  jobStage: string;
  jobRefunded: string;
}

export interface StealResult {
  account: string;
  evm: Hex;
  jobId: string;
  before: StealState;
  after: StealState;
  attempts: StealAttempt[];
  unchanged: boolean;
}

const registry = qorechainRegistry();
const clip = (s: string) => (s.length > 400 ? `${s.slice(0, 400)}…` : s);

async function state(ctx: IkrarCtx, at: Hex, k: ClassicalKeyFile, evm: Hex): Promise<StealState> {
  const [bal, acct, nonce, w, pqc, job] = await Promise.all([
    ctx.lane.balance(k.cosmos),
    ctx.lane.account(k.cosmos),
    ctx.evm.nonce(evm),
    ctx.lane.window(k.cosmos),
    ctx.lane.pqcStatus(k.cosmos),
    jobOf(ctx, at, evm, BigInt(k.jobId)),
  ]);
  return {
    balanceUqor: bal.toString(),
    sequence: (acct?.sequence ?? 0n).toString(),
    evmNonce: nonce,
    windowLive: w.live,
    keyRegistered: pqc.registered,
    jobStage: STAGES[job.stage] ?? String(job.stage),
    jobRefunded: job.refunded.toString(),
  };
}

/** Run the drill. `thief` is the address the stolen QOR would go to. */
export async function stealDrill(ctx: IkrarCtx, at: Hex, k: ClassicalKeyFile, thief: { cosmos: string; evm: Hex }): Promise<StealResult> {
  const evmAccount = privateKeyToAccount(k.privateKey as Hex);
  const evm = evmAccount.address;
  const before = await state(ctx, at, k, evm);
  const attempts: StealAttempt[] = [];

  const native = async (action: StealAction, msg: { typeUrl: string; value: unknown }, kind: GasKind) => {
    const acct = await ctx.lane.account(k.cosmos);
    if (!acct) throw new Error('the practice account is not on chain');
    const signed = signClassicalEth({
      account: { privateKey: k.privateKey, publicKey: k.publicKey },
      chainId: ctx.config.nativeId,
      accountNumber: acct.accountNumber,
      sequence: acct.sequence,
      messages: [msg as never],
      fee: feeFor(ctx.config, kind),
      encodeMessage: (m) => registry.encodeAsAny(m as never),
    });
    try {
      const inc = await ctx.lane.broadcast(signed.txRawBytes);
      attempts.push({ action, lane: 'native', accepted: true, answer: `included: ${inc.hash} at height ${inc.height}` });
    } catch (e) {
      attempts.push({ action, lane: 'native', accepted: false, answer: clip(e instanceof Error ? e.message : String(e)) });
    }
  };

  await native('bank-send', { typeUrl: MSG_SEND_TYPE_URL, value: { fromAddress: k.cosmos, toAddress: thief.cosmos, amount: [{ denom: ctx.config.denom, amount: '100000' }] } }, 'send');
  await native('window-open', openEvmWindowMsg({ sender: k.cosmos, blocks: 600, maxTxs: 10, maxValue: '5000000' }), 'openWindow');

  // The job's deposit, straight through the EVM lane with the classical key: refund early to drain it.
  try {
    const raw = await evmAccount.signTransaction({
      type: 'eip1559',
      chainId: ctx.config.evmId,
      nonce: before.evmNonce,
      to: at,
      data: encodeFunctionData({ abi: ctx.art.abi, functionName: 'refund', args: [BigInt(k.jobId)] }),
      value: 0n,
      gas: 300000n,
      maxFeePerGas: BigInt(ctx.config.evmFees.maxFeePerGasWei),
      maxPriorityFeePerGas: BigInt(ctx.config.evmFees.priorityFeeWei),
    });
    const r = await ctx.evm.sendAndWait(raw);
    attempts.push({ action: 'evm-refund', lane: 'evm', accepted: r.success, answer: `${r.success ? 'mined' : 'reverted'}: ${r.hash}` });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    const detail = m.split('\n').find((l) => /Details:/.test(l)) ?? m.split('\n')[0]!;
    attempts.push({ action: 'evm-refund', lane: 'evm', accepted: false, answer: clip(detail.trim()) });
  }

  // Replace the post-quantum key with one the thief made, with a valid proof of possession for it.
  const thiefKey = generatePqcKeypair();
  const proof = signProofOfPossession({ chainId: ctx.config.nativeId, account: k.cosmos, keypair: thiefKey });
  const ecdsa = Uint8Array.from(Buffer.from(k.publicKey.slice(2), 'hex'));
  await native('pq-key-replace', buildRegisterPqcKeyMsg(k.cosmos, { pqcKeypair: thiefKey, ecdsaPubkey: ecdsa, proofOfPossession: proof }) as never, 'registerKey');

  const after = await state(ctx, at, k, evm);
  const unchanged = JSON.stringify(before) === JSON.stringify(after);
  return { account: k.cosmos, evm, jobId: k.jobId, before, after, attempts, unchanged };
}

/** The practice job's deposit, for the page. */
export const PRACTICE_DEPOSIT = parseEther('0.1');
