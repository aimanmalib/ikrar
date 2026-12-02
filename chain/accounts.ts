import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { deriveUnifiedAccount, generateMnemonic, validateMnemonic, type UnifiedAccount } from '@qorechain/sdk';

/**
 * Ikrar's testnet accounts come from one phrase made for this project. The phrase lives in a JSON file outside git
 * (state/accounts.json by default, mode 600). Only this module reads it; nothing here prints or returns the phrase.
 * Pattern adapted from Sisir (aimanmalib/sisir, scripts/testnet/src/accounts.ts, Apache-2.0).
 */

export const ROLES = ['homeowner', 'installer', 'meter', 'keyless'] as const;
export type Role = (typeof ROLES)[number];

export function readMnemonic(path: string): string {
  const mode = statSync(path).mode & 0o777;
  if ((mode & 0o077) !== 0) throw new Error(`accounts file mode is ${mode.toString(8)}; it must be 600`);
  let parsed: { version?: unknown; mnemonic?: unknown };
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8')) as typeof parsed;
  } catch {
    throw new Error('accounts file is not JSON'); // the parser's message could quote the file
  }
  if (parsed.version !== 1 || typeof parsed.mnemonic !== 'string' || !validateMnemonic(parsed.mnemonic))
    throw new Error('accounts file has an unknown shape');
  return parsed.mnemonic;
}

/** Create the accounts file once. Returns false when it already exists; never overwrites. */
export function createAccountsFile(path: string): boolean {
  if (existsSync(path)) return false;
  writeFileSync(path, JSON.stringify({ version: 1, mnemonic: generateMnemonic(256) }) + '\n', { mode: 0o600, flag: 'wx' });
  chmodSync(path, 0o600);
  return true;
}

export async function deriveRoles(mnemonic: string, indexes: Record<Role, number>): Promise<Record<Role, UnifiedAccount>> {
  const out = {} as Record<Role, UnifiedAccount>;
  for (const role of ROLES) out[role] = await deriveUnifiedAccount(mnemonic, indexes[role]);
  return out;
}

/** Public part only: what may be printed, committed or shown on the page. */
export function publicView(accounts: Record<Role, UnifiedAccount>): Record<Role, { cosmos: string; evm: string }> {
  const out = {} as Record<Role, { cosmos: string; evm: string }>;
  for (const role of ROLES) out[role] = { cosmos: accounts[role].cosmos, evm: accounts[role].evm };
  return out;
}
