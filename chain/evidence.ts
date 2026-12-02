import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { TestnetConfig } from './config.js';
import type { Evidence } from './ikrar.js';

/** evidence/testnet.json: the public record of every transaction and refusal. Addresses and hashes only, never keys. */
export function loadEvidence(path: string, c: TestnetConfig): Evidence {
  if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8')) as Evidence;
  return { network: { nativeId: c.nativeId, evmId: c.evmId, rest: c.rest, evmRpc: c.evmRpc }, accounts: {}, keys: {}, transfers: [], jobs: [], probes: [] };
}

export function saveEvidence(path: string, ev: Evidence): void {
  const text = JSON.stringify(ev, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n';
  if (/mnemonic|secretKey|privateKey/i.test(text)) throw new Error('evidence would hold a secret; not written');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path + '.tmp', text);
  renameSync(path + '.tmp', path);
}
