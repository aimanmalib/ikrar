import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Evidence, IkrarCtx } from '../chain/ikrar.js';
import { createApp, safeFile } from '../server/app.js';

const dir = mkdtempSync(join(tmpdir(), 'ikrar-web-'));
mkdirSync(join(dir, 'web'));
writeFileSync(join(dir, 'web/index.html'), '<!doctype html><title>t</title>');
writeFileSync(join(dir, 'secret.txt'), 'no');
mkdirSync(join(dir, 'video'));
writeFileSync(join(dir, 'video/a.mp4'), Buffer.alloc(1000, 7));

const evidence: Evidence = {
  network: { nativeId: 'x', evmId: 9800, rest: '', evmRpc: '' },
  accounts: {}, keys: {}, transfers: [], jobs: [], probes: [],
  usedSignature: { jobId: '0', action: 'Install', signer: 'installer', nonce: 0, signature: '0xabcd' },
};
let server: Server;
let base = '';
let clock = 0;

beforeAll(async () => {
  const handle = createApp({
    webDir: join(dir, 'web'),
    videoDir: join(dir, 'video'),
    evidence: () => evidence,
    ctx: { config: { explorer: 'https://ex' } } as unknown as IkrarCtx,
    contract: () => '',
    checksPerMinute: 2,
    now: () => clock,
  });
  server = createServer((q, s) => void handle(q, s));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('safeFile', () => {
  it('refuses paths that leave the folder', () => {
    expect(safeFile(join(dir, 'web'), '/../secret.txt')).toBeUndefined();
    expect(safeFile(join(dir, 'web'), '/%2e%2e/secret.txt')).toBeUndefined();
    expect(safeFile(join(dir, 'web'), '/%E0%A4%A')).toBeUndefined();
    expect(safeFile(join(dir, 'web'), '/')).toBe(join(dir, 'web/index.html'));
  });
});

describe('server', () => {
  it('serves the page with security headers', async () => {
    const r = await fetch(base + '/');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });

  it('never hands out the used signature in the public state', async () => {
    const body = (await (await fetch(base + '/api/state')).json()) as Record<string, unknown>;
    expect(body.usedSignature).toBeUndefined();
    expect(body.explorer).toBe('https://ex');
  });

  it('serves video byte ranges as 206 video/mp4', async () => {
    const r = await fetch(base + '/video/a.mp4', { headers: { range: 'bytes=0-99' } });
    expect(r.status).toBe(206);
    expect(r.headers.get('content-type')).toBe('video/mp4');
    expect(r.headers.get('content-range')).toBe('bytes 0-99/1000');
    expect((await r.arrayBuffer()).byteLength).toBe(100);
  });

  it('knows only the live checks, and limits them per client', async () => {
    expect((await fetch(base + '/api/check/wrong-signer', { method: 'POST' })).status).toBe(404);
    expect((await fetch(base + '/api/check/forged')).status).toBe(404);
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await fetch(base + '/api/check/forged', { method: 'POST' })).status);
    expect(statuses).toEqual([503, 503, 429]);
    clock += 61_000;
    expect((await fetch(base + '/api/check/forged', { method: 'POST' })).status).toBe(503);
  });
});

describe('state', () => {
  it('keeps the contract address a string even when the evidence records a deployment', async () => {
    evidence.contract = { address: '0x1', evm_tx: '0x2', window_tx: 'A', block: 1, gasUsed: 1, codeHash: '0x3' };
    clock += 120_000;
    const body = (await (await fetch(base + '/api/state')).json()) as Record<string, unknown>;
    expect(typeof body.contract).toBe('string');
    expect((body.deployment as { evm_tx: string }).evm_tx).toBe('0x2');
  });
});

describe('versioned assets', () => {
  it('adds a content hash to the script and stylesheet URLs of the page', async () => {
    writeFileSync(join(dir, 'web/index.html'), '<link href="/styles.css"><script src="/app.js"></script>');
    writeFileSync(join(dir, 'web/app.js'), 'one');
    const a = await (await fetch(base + '/')).text();
    writeFileSync(join(dir, 'web/app.js'), 'two');
    const b = await (await fetch(base + '/')).text();
    expect(a).toMatch(/\/app\.js\?v=[0-9a-f]{10}/);
    expect(a).not.toBe(b);
  });
});

describe('steal drill endpoint', () => {
  it('is off without a key file, and limits drills per client per minute', async () => {
    expect((await fetch(base + '/api/steal', { method: 'POST' })).status).toBe(503);
    let calls = 0;
    const handle = createApp({
      webDir: join(dir, 'web'), evidence: () => evidence, ctx: { config: { explorer: 'x' } } as unknown as IkrarCtx,
      contract: () => '', checksPerMinute: 2, now: () => clock,
      steal: { perIpPerMinute: 1, run: async () => { calls++; return { unchanged: true } as never; } },
    });
    const srv = createServer((q, s) => void handle(q, s));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const b = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    expect((await fetch(b + '/api/steal', { method: 'POST' })).status).toBe(200);
    expect((await fetch(b + '/api/steal', { method: 'POST' })).status).toBe(429);
    clock += 61_000;
    expect((await fetch(b + '/api/steal', { method: 'POST' })).status).toBe(200);
    expect(calls).toBe(2);
    srv.close();
  });
});
