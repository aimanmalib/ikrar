import { openEvmWindowMsg } from '@qorechain/sdk';
import { decodeErrorResult, type Abi, type Hex } from 'viem';
import { send, type Actor, type Ctx, type EvmTxRequest, type TxRecord } from './actor.js';
import type { EvmLane, EvmReceipt } from './evm.js';

/**
 * EVM windows. On QoreChain an EVM transaction is accepted only inside a window opened by a hybrid-signed Native
 * transaction. Ikrar scopes every window it can: the target is the Ikrar contract alone, with a transaction count and
 * a value cap sized to the calls it is opened for. A deployment cannot be scoped (the chain refuses a creation in a
 * scoped window), so it gets a one-transaction window with no target list. Adapted from Sisir
 * (aimanmalib/sisir, scripts/testnet/src/ledger.ts, Apache-2.0).
 */

export interface EvmCtx extends Ctx {
  evm: EvmLane;
}

const WEI_PER_UQOR = 10n ** 12n;

/** wei to uqor, rounded up. */
export function weiToUqor(wei: bigint): bigint {
  return (wei + WEI_PER_UQOR - 1n) / WEI_PER_UQOR;
}

/** The window's value cap: what the calls move plus gas limit × fee cap for each, in uqor. */
export function windowValue(calls: { gas: bigint; value?: bigint }[], maxFeePerGas: bigint): bigint {
  return calls.reduce((sum, c) => sum + weiToUqor((c.value ?? 0n) + c.gas * maxFeePerGas), 0n);
}

export interface WindowRecord extends TxRecord {
  blocks: number;
  maxTxs: number;
  maxValueUqor: string;
  allowedTargets: string[];
}

/** Open a window for exactly `calls`, scoped to `targets` (empty only for a deployment). Never widens a live one. */
export async function openWindow(ctx: EvmCtx, actor: Actor, calls: { gas: bigint; value?: bigint }[], targets: Hex[]): Promise<WindowRecord> {
  // A live window is never widened or replaced: wait for it to end (bounded), then open the new one.
  for (let i = 0; ; i++) {
    const before = await ctx.lane.window(actor.cosmos);
    if (!before.live) break;
    if (i >= 90) throw new Error(`${actor.role}: a window is still open for ${before.remainingBlocks} more blocks`);
    ctx.log(`${actor.role}: waiting for the open window to end (${before.remainingBlocks} blocks)`);
    await new Promise((r) => setTimeout(r, 4000));
  }
  const maxValue = windowValue(calls, BigInt(ctx.config.evmFees.maxFeePerGasWei));
  const msg = openEvmWindowMsg({
    sender: actor.cosmos,
    blocks: ctx.config.window.blocks,
    maxTxs: calls.length,
    maxValue: maxValue.toString(),
    ...(targets.length ? { allowedTargets: targets } : {}),
  });
  const rec = await send(ctx, actor, [msg], 'openWindow', false);
  const after = await ctx.lane.window(actor.cosmos);
  if (!after.live) throw new Error(`${actor.role}: window ${rec.tx} left no live window`);
  ctx.log(`${actor.role}: window for ${calls.length} tx, ${maxValue} uqor, targets [${targets.join(', ')}]: ${rec.tx}`);
  return { ...rec, blocks: ctx.config.window.blocks, maxTxs: calls.length, maxValueUqor: maxValue.toString(), allowedTargets: targets };
}

/** Sign at the current nonce (opening a window advances it), send with an explicit gas limit, require success. */
export async function sendEvm(ctx: EvmCtx, actor: Actor, tx: Pick<EvmTxRequest, 'to' | 'data' | 'value' | 'gas'>): Promise<EvmReceipt> {
  const nonce = await ctx.evm.nonce(actor.evm);
  const raw = await actor.signEvm({
    ...tx,
    chainId: ctx.config.evmId,
    nonce,
    maxFeePerGas: BigInt(ctx.config.evmFees.maxFeePerGasWei),
    maxPriorityFeePerGas: BigInt(ctx.config.evmFees.priorityFeeWei),
  });
  const r = await ctx.evm.sendAndWait(raw);
  if (!r.success) throw new Error(`${actor.role}: EVM tx ${r.hash} reverted at block ${r.blockNumber}`);
  return r;
}

export function errorName(abi: Abi, data: Hex): string {
  try {
    const d = decodeErrorResult({ abi, data });
    return d.errorName;
  } catch {
    return data === '0x' ? 'empty revert' : `unknown error ${data.slice(0, 10)}`;
  }
}
