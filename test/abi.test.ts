import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..');
const built = resolve(root, 'contracts/out/Ikrar.sol/Ikrar.json');

describe('config/Ikrar.abi.json', () => {
  it.skipIf(!existsSync(built))('matches the ABI of the current forge build', () => {
    const a = JSON.parse(readFileSync(resolve(root, 'config/Ikrar.abi.json'), 'utf8')) as { abi: unknown };
    const b = JSON.parse(readFileSync(built, 'utf8')) as { abi: unknown };
    expect(a.abi).toEqual(b.abi);
  });
});
