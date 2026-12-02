import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Role } from './accounts.js';

/** config/testnet.json: every value of the chain side that may change. */
export interface TestnetConfig {
  nativeId: string;
  evmId: number;
  rest: string;
  evmRpc: string;
  explorer: string;
  /** Query the explorer needs to open a testnet page, such as ?network=testnet. */
  explorerQuery: string;
  denom: string;
  decimals: number;
  gasPriceUqor: string;
  gas: { send: number; registerKey: number; openWindow: number };
  evmFees: { maxFeePerGasWei: string; priorityFeeWei: string };
  window: { blocks: number };
  waitSeconds: number;
  pollSeconds: number;
  accounts: Record<Role, number>;
  funding: { installerQor: string; meterQor: string };
  evidence: string;
}

export function loadTestnet(root: string): TestnetConfig {
  return JSON.parse(readFileSync(resolve(root, 'config/testnet.json'), 'utf8')) as TestnetConfig;
}
