import { describe, expect, it } from 'vitest';
import { hexToBytes } from 'viem';
import { DOMAIN, milestoneMessage } from '../chain/message.js';

describe('milestoneMessage', () => {
  const base = {
    chainId: 9800,
    contract: '0x1111111111111111111111111111111111111111' as const,
    jobId: 7n,
    signer: '0x2222222222222222222222222222222222222222' as const,
    nonce: 3,
  };

  it('packs domain, chain, contract, job, action, signer, nonce and reading in order', () => {
    const m = hexToBytes(milestoneMessage({ ...base, action: 'Production', cumulativeWh: 5000n, readAt: 1_800_000_000n }));
    // 18 + 32 + 20 + 32 + 1 + 20 + 4 + 8 + 8
    expect(m.length).toBe(DOMAIN.length + 32 + 20 + 32 + 1 + 20 + 4 + 8 + 8);
    expect(new TextDecoder().decode(m.slice(0, DOMAIN.length))).toBe(DOMAIN);
    expect(m[DOMAIN.length + 32 + 20 + 32]).toBe(3);
  });

  it('changes with every bound field', () => {
    const a = milestoneMessage({ ...base, action: 'Install' });
    expect(milestoneMessage({ ...base, action: 'Commission' })).not.toBe(a);
    expect(milestoneMessage({ ...base, action: 'Install', nonce: 4 })).not.toBe(a);
    expect(milestoneMessage({ ...base, action: 'Install', chainId: 1 })).not.toBe(a);
    expect(milestoneMessage({ ...base, action: 'Install', jobId: 8n })).not.toBe(a);
  });
});
