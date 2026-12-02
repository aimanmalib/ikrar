import { pqcStatusPublicKey } from '@qorechain/sdk';
import { bytesToHex, decodeFunctionData, type Hex } from 'viem';
import type { Evidence, IkrarCtx } from '../chain/ikrar.js';
import { milestoneMessage, type ActionName } from '../chain/message.js';

/**
 * Every recorded milestone signature, so the page can check it again in the browser with @qorechain/pqc:
 * the signature is read back from the transaction's own calldata, the message is rebuilt from the recorded fields
 * (as Ikrar.milestoneMessage builds it), and the public key is the one the signer registered on chain.
 */

export interface SignatureItem {
  jobId: string;
  step: ActionName;
  signer: string;
  tx: Hex;
  message: Hex;
  signature: Hex;
  publicKey: Hex;
}

export async function recordedSignatures(ctx: IkrarCtx, ev: Evidence, at: Hex): Promise<SignatureItem[]> {
  const keys = new Map<string, Hex>();
  const keyOf = async (cosmos: string): Promise<Hex> => {
    let k = keys.get(cosmos);
    if (!k) {
      const pub = pqcStatusPublicKey(await ctx.lane.pqcStatus(cosmos));
      if (!pub) throw new Error(`no registered key for ${cosmos}`);
      k = bytesToHex(pub);
      keys.set(cosmos, k);
    }
    return k;
  };
  const out: SignatureItem[] = [];
  for (const job of ev.jobs) {
    for (const s of job.steps) {
      if (s.step !== 'Install' && s.step !== 'Commission' && s.step !== 'Production') continue;
      const who = ev.accounts[s.signer!]!;
      const input = await ctx.evm.txInput(s.evm_tx);
      const { args } = decodeFunctionData({ abi: ctx.art.abi, data: input });
      const a = args as readonly unknown[];
      const signature = a[a.length - 1] as Hex;
      const message = milestoneMessage({
        chainId: ctx.config.evmId, contract: at, jobId: BigInt(job.id), action: s.step, signer: who.evm as Hex, nonce: s.nonce!,
        cumulativeWh: s.step === 'Production' ? BigInt(s.cumulativeWh!) : 0n, readAt: s.step === 'Production' ? BigInt(s.readAt!) : 0n,
      });
      out.push({ jobId: job.id, step: s.step, signer: s.signer!, tx: s.evm_tx, message, signature, publicKey: await keyOf(who.cosmos) });
    }
  }
  return out;
}
