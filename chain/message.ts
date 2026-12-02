import { encodePacked, type Hex } from 'viem';

/** Ikrar.DOMAIN */
export const DOMAIN = 'Ikrar:milestone:v1';

export const ACTION = { Install: 1, Commission: 2, Production: 3 } as const;
export type ActionName = keyof typeof ACTION;

export const STAGES = ['None', 'Funded', 'Installed', 'Commissioned', 'Released', 'Refunded'] as const;

/** The bytes a signer signs for one step, as `Ikrar.milestoneMessage` builds them. */
export function milestoneMessage(p: {
  chainId: number;
  contract: Hex;
  jobId: bigint;
  action: ActionName;
  signer: Hex;
  nonce: number;
  cumulativeWh?: bigint;
  readAt?: bigint;
}): Hex {
  return encodePacked(
    ['string', 'uint256', 'address', 'uint256', 'uint8', 'address', 'uint32', 'uint64', 'uint64'],
    [DOMAIN, BigInt(p.chainId), p.contract, p.jobId, ACTION[p.action], p.signer, p.nonce, p.cumulativeWh ?? 0n, p.readAt ?? 0n],
  );
}
