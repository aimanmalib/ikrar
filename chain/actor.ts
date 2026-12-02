import {
  EthNativeSigner,
  MSG_SEND_TYPE_URL,
  buildRegisterPqcKeyMsg,
  isRegisteredPqcKey,
  signProofOfPossession,
  validateClassicalKeyForSender,
  type PqcKeypair,
  type SignBytesVersion,
  type UnifiedAccount,
} from '@qorechain/sdk';
import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Role } from './accounts.js';
import type { TestnetConfig } from './config.js';
import type { Lane } from './lane.js';

/**
 * One account Ikrar acts for, with its keys kept inside the closures. Adapted from Sisir
 * (aimanmalib/sisir, scripts/testnet/src/setup.ts, Apache-2.0).
 */

export interface SignRequest {
  messages: { typeUrl: string; value: unknown }[];
  fee: Fee;
  accountNumber: bigint;
  sequence: bigint;
  /** True only for the key registration itself; everything else is signed hybrid (secp256k1 + ML-DSA-87). */
  classical: boolean;
}

export interface Fee {
  amount: { denom: string; amount: string }[];
  gas: string;
}

/** One EVM transaction (EIP-1559). No `to` deploys `data` as creation code. */
export interface EvmTxRequest {
  chainId: number;
  nonce: number;
  to?: Hex;
  data: Hex;
  value?: bigint;
  gas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

export interface Actor {
  role: Role;
  cosmos: string;
  evm: Hex;
  ecdsaPubkey: Uint8Array;
  pqc: PqcKeypair;
  sign(r: SignRequest): Uint8Array;
  signEvm(tx: EvmTxRequest): Promise<Hex>;
}

export function actorFrom(role: Role, account: UnifiedAccount, chainId: string, version: SignBytesVersion): Actor {
  const signer = (mode: 'hybrid' | 'classical') => new EthNativeSigner(account, { signMode: mode, signBytesVersion: version });
  const hybrid = signer('hybrid');
  const classical = signer('classical');
  const evmKey = privateKeyToAccount(account.privateKey as Hex);
  if (evmKey.address.toLowerCase() !== account.evm.toLowerCase()) throw new Error(`${role}: EVM key does not match ${account.evm}`);
  return {
    role,
    cosmos: account.cosmos,
    evm: evmKey.address,
    ecdsaPubkey: Uint8Array.from(Buffer.from(account.publicKey.replace(/^0x/, ''), 'hex')),
    pqc: account.pqc,
    sign: (r) =>
      (r.classical ? classical : hybrid).sign({
        chainId,
        messages: r.messages as never,
        fee: r.fee,
        accountNumber: r.accountNumber,
        sequence: r.sequence,
      }).txRawBytes,
    signEvm: (tx) => evmKey.signTransaction({ type: 'eip1559', value: 0n, ...tx }),
  };
}

export type GasKind = keyof TestnetConfig['gas'];

/** Fixed gas limit × gas price, rounded up, in the base denom. */
export function feeFor(c: TestnetConfig, kind: GasKind): Fee {
  const gas = BigInt(c.gas[kind]);
  const [whole, frac = ''] = c.gasPriceUqor.split('.');
  const scale = 10n ** BigInt(frac.length);
  const amount = (gas * BigInt(whole! + frac) + scale - 1n) / scale;
  return { amount: [{ denom: c.denom, amount: amount.toString() }], gas: gas.toString() };
}

export function toBase(qor: string, decimals: number): bigint {
  if (!/^\d+(\.\d+)?$/.test(qor)) throw new Error(`not a QOR amount: ${qor}`);
  const [w, f = ''] = qor.split('.');
  if (f.length > decimals) throw new Error(`too many decimals: ${qor}`);
  return BigInt(w!) * 10n ** BigInt(decimals) + BigInt(f.padEnd(decimals, '0') || '0');
}

export interface TxRecord {
  tx: string;
  height: number;
  gasUsed: number;
}

export interface Ctx {
  lane: Lane;
  config: TestnetConfig;
  log: (line: string) => void;
}

export async function send(ctx: Ctx, actor: Actor, messages: SignRequest['messages'], kind: GasKind, classical: boolean): Promise<TxRecord> {
  const acct = await ctx.lane.account(actor.cosmos);
  if (!acct) throw new Error(`${actor.role} ${actor.cosmos} is not on chain yet (no funds)`);
  const bytes = actor.sign({ messages, fee: feeFor(ctx.config, kind), accountNumber: acct.accountNumber, sequence: acct.sequence, classical });
  const inc = await ctx.lane.broadcast(bytes);
  return { tx: inc.hash, height: inc.height, gasUsed: inc.gasUsed };
}

/** True when the account holds this actor's key, registered and proven. Another key on chain throws. */
export async function keyReady(ctx: Ctx, actor: Actor): Promise<boolean> {
  const status = await ctx.lane.pqcStatus(actor.cosmos);
  if (!status.registered) return false;
  if (isRegisteredPqcKey(status, actor.pqc.publicKey) === false) throw new Error(`${actor.role} ${actor.cosmos} has another ML-DSA-87 key registered`);
  return status.possessionProven !== false;
}

/** Send `amountQor` from the homeowner to `to` unless `to` already holds at least that much. Signed hybrid. */
export async function topUp(ctx: Ctx, from: Actor, to: Actor, amountQor: string): Promise<TxRecord | undefined> {
  const amount = toBase(amountQor, ctx.config.decimals);
  if ((await ctx.lane.balance(to.cosmos)) >= amount) {
    ctx.log(`${to.role} already holds ${amountQor} QOR or more`);
    return undefined;
  }
  const msg = {
    typeUrl: MSG_SEND_TYPE_URL,
    value: { fromAddress: from.cosmos, toAddress: to.cosmos, amount: [{ denom: ctx.config.denom, amount: amount.toString() }] },
  };
  const rec = await send(ctx, from, [msg], 'send', false);
  ctx.log(`sent ${amountQor} QOR ${from.role} -> ${to.role}: ${rec.tx} at height ${rec.height}`);
  return rec;
}

/**
 * Register the actor's ML-DSA-87 key with a proof of possession bound to its account and the chain. The only
 * transaction signed classically, because the chain does not know the post-quantum key yet. The keyless account is
 * never registered: it is the refused case.
 */
export async function registerKey(ctx: Ctx, actor: Actor): Promise<TxRecord | undefined> {
  if (actor.role === 'keyless') throw new Error('the keyless account stays without a key');
  if (await keyReady(ctx, actor)) {
    ctx.log(`${actor.role}: key already registered and proven`);
    return undefined;
  }
  const status = await ctx.lane.pqcStatus(actor.cosmos);
  if (status.registered) throw new Error(`${actor.role}: key registered without proof of possession; rotate it by hand`);
  validateClassicalKeyForSender(actor.cosmos, actor.ecdsaPubkey);
  const proof = signProofOfPossession({ chainId: ctx.config.nativeId, account: actor.cosmos, keypair: actor.pqc });
  const msg = buildRegisterPqcKeyMsg(actor.cosmos, { pqcKeypair: actor.pqc, ecdsaPubkey: actor.ecdsaPubkey, proofOfPossession: proof });
  const rec = await send(ctx, actor, [msg as SignRequest['messages'][number]], 'registerKey', true);
  if (!(await keyReady(ctx, actor))) throw new Error(`${actor.role}: registration ${rec.tx} did not leave a proven key`);
  ctx.log(`${actor.role}: registered ML-DSA-87 key: ${rec.tx} at height ${rec.height}`);
  return rec;
}
