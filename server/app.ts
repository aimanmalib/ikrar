import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import type { Hex } from 'viem';
import { checkCase, jobOf, LIVE_CASES, type CaseName, type Evidence, type IkrarCtx } from '../chain/ikrar.js';
import { STAGES } from '../chain/message.js';
import type { Runner } from './run.js';
import type { StealResult } from '../chain/steal.js';
import { recordedSignatures, type SignatureItem } from './signatures.js';

/**
 * The demo server: the static page, the recorded evidence with the live state of each job, and the live refusal
 * checks. It holds no key: every check is an eth_call from a public address, and the forged signature comes from a
 * fresh key made per request.
 */

export interface AppOptions {
  webDir: string;
  videoDir?: string;
  evidence: () => Evidence;
  ctx: IkrarCtx;
  contract: () => string;
  /** Live checks per client per minute. */
  checksPerMinute: number;
  runner?: Runner;
  /** The classical-key drill; absent = the button is off. */
  steal?: { run: () => Promise<StealResult>; perIpPerMinute: number };
  now?: () => number;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.vtt': 'text/vtt; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'content-security-policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; media-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

function json(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS });
  res.end(text);
}

/** Resolve a URL path inside `dir`, or undefined when it escapes it or is not a file. */
export function safeFile(dir: string, urlPath: string): string | undefined {
  let p: string;
  try {
    p = decodeURIComponent(urlPath.split('?')[0]!);
  } catch {
    return undefined;
  }
  if (p.includes('\0')) return undefined;
  const base = resolve(dir);
  const full = normalize(join(base, p));
  if (full !== base && !full.startsWith(base + sep)) return undefined;
  const file = existsSync(full) && statSync(full).isDirectory() ? join(full, 'index.html') : full;
  return existsSync(file) && statSync(file).isFile() ? file : undefined;
}

/**
 * The page with its script and stylesheet URLs carrying a content hash. A CDN in front may keep .js and .css for hours
 * whatever Cache-Control says, so a new deploy must change their URLs.
 */
export function versionedIndex(file: string): string {
  const dir = resolve(file, '..');
  let html = readFileSync(file, 'utf8');
  for (const asset of ['app.js', 'styles.css']) {
    const p = join(dir, asset);
    if (!existsSync(p)) continue;
    const v = createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 10);
    html = html.replaceAll(`"/${asset}"`, `"/${asset}?v=${v}"`);
  }
  return html;
}

function sendFile(req: IncomingMessage, res: ServerResponse, file: string): void {
  if (file.endsWith('index.html')) {
    const body = Buffer.from(versionedIndex(file));
    res.writeHead(200, { 'content-type': TYPES['.html']!, 'content-length': body.length, 'cache-control': 'no-cache, no-transform', ...SECURITY_HEADERS });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  const type = TYPES[extname(file)] ?? 'application/octet-stream';
  const size = statSync(file).size;
  const cache = extname(file) === '.html' ? 'no-cache, no-transform' : 'public, max-age=300';
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(size - 1, end);
    if (start > end) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      res.end();
      return;
    }
    res.writeHead(206, { 'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes', 'cache-control': cache, ...SECURITY_HEADERS });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes', 'cache-control': cache, ...SECURITY_HEADERS });
  if (req.method === 'HEAD') return void res.end();
  createReadStream(file).pipe(res);
}

/** Client key for the rate limits: Cloudflare's client address, else the first X-Forwarded-For hop, else the socket. */
export function clientKey(req: IncomingMessage): string {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf) return cf;
  const xff = req.headers['x-forwarded-for'];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim();
  return first || req.socket.remoteAddress || '?';
}

export function createApp(o: AppOptions) {
  const now = o.now ?? Date.now;
  const hits = new Map<string, number[]>();
  let stateCache: { at: number; body: unknown } | undefined;
  const stealHits = new Map<string, number[]>();
  let sigCache: Promise<SignatureItem[]> | undefined;
  let stealing = false;

  function allow(key: string): boolean {
    const t = now();
    const list = (hits.get(key) ?? []).filter((x) => t - x < 60_000);
    if (list.length >= o.checksPerMinute) {
      hits.set(key, list);
      return false;
    }
    list.push(t);
    hits.set(key, list);
    if (hits.size > 5000) hits.clear();
    return true;
  }

  async function state(): Promise<unknown> {
    if (stateCache && now() - stateCache.at < 15_000) return stateCache.body;
    const ev = o.evidence();
    const at = o.contract() as Hex;
    const from = (ev.accounts.homeowner?.evm ?? at) as Hex;
    const jobs = await Promise.all(
      ev.jobs.map(async (j) => {
        let live: Record<string, unknown> | null = null;
        if (at && j.id !== '') {
          try {
            const v = await jobOf(o.ctx, at, from, BigInt(j.id));
            live = { stage: STAGES[v.stage], paid: v.paid.toString(), refunded: v.refunded.toString(), lastWh: v.lastWh.toString(), nonce: v.nonce, deadline: v.deadline.toString() };
          } catch {
            live = null;
          }
        }
        return { ...j, live };
      }),
    );
    const { usedSignature: _drop, ...rest } = ev;
    const { contract: deployment, ...others } = rest;
    const body = { ...others, deployment, contract: at, explorer: o.ctx.config.explorer, explorerQuery: o.ctx.config.explorerQuery ?? '', jobs, liveCases: LIVE_CASES, readAt: new Date(now()).toISOString() };
    stateCache = { at: now(), body };
    return body;
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x');
    try {
      if (url.pathname === '/healthz') return json(res, 200, { ok: true });
      if (url.pathname === '/api/state' && req.method === 'GET') return json(res, 200, await state());
      if (url.pathname === '/api/run' && req.method === 'POST') {
        if (!o.runner) return json(res, 503, { error: 'the run button is not available on this server' });
        const r = await o.runner.start(clientKey(req));
        return r.ok ? json(res, r.joined ? 200 : 202, { run: r.run, joined: r.joined }) : json(res, r.status, { error: r.error, code: r.code });
      }
      if (url.pathname === '/api/run' && req.method === 'GET') {
        if (!o.runner) return json(res, 200, { available: false, reason: 'not available', running: null, recent: [] });
        return json(res, 200, { ...o.runner.status(), recent: o.runner.recent().slice(0, 5) });
      }
      if (url.pathname.startsWith('/api/run/') && req.method === 'GET') {
        const run = o.runner?.get(url.pathname.slice('/api/run/'.length));
        return run ? json(res, 200, run) : json(res, 404, { error: 'unknown run' });
      }
      if (url.pathname === '/api/signatures' && req.method === 'GET') {
        const at = o.contract();
        if (!at) return json(res, 503, { error: 'the contract is not deployed yet' });
        sigCache ??= recordedSignatures(o.ctx, o.evidence(), at as Hex).catch((e: unknown) => {
          sigCache = undefined;
          throw e;
        });
        return json(res, 200, { signatures: await sigCache });
      }
      if (url.pathname === '/api/steal' && req.method === 'POST') {
        if (!o.steal) return json(res, 503, { error: 'the drill is not available on this server' });
        if (stealing) return json(res, 429, { error: 'a drill is running; try again in a few seconds' });
        const k = 'steal:' + clientKey(req);
        const tt = now();
        const list = (stealHits.get(k) ?? []).filter((x) => tt - x < 60_000);
        if (list.length >= o.steal.perIpPerMinute) return json(res, 429, { error: 'too many drills from here; wait a minute' });
        list.push(tt);
        stealHits.set(k, list);
        if (stealHits.size > 5000) stealHits.clear();
        stealing = true;
        try {
          return json(res, 200, await o.steal.run());
        } finally {
          stealing = false;
        }
      }
      if (url.pathname.startsWith('/api/check/') && req.method === 'POST') {
        const kase = url.pathname.slice('/api/check/'.length) as CaseName;
        if (!(LIVE_CASES as readonly string[]).includes(kase)) return json(res, 404, { error: 'unknown check' });
        if (!allow(clientKey(req))) return json(res, 429, { error: 'too many checks; wait a minute' });
        const at = o.contract();
        if (!at) return json(res, 503, { error: 'the contract is not deployed yet' });
        const started = now();
        const rec = await checkCase(o.ctx, o.evidence(), at as Hex, kase);
        return json(res, 200, { ...rec, refused: true, ms: now() - started, at: new Date(now()).toISOString() });
      }
      if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'not found' });
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method not allowed' });
      if (o.videoDir && url.pathname.startsWith('/video/')) {
        const f = safeFile(o.videoDir, url.pathname.slice('/video'.length));
        if (f) return sendFile(req, res, f);
      }
      const f = safeFile(o.webDir, url.pathname);
      if (f) return sendFile(req, res, f);
      const index = safeFile(o.webDir, '/index.html');
      if (index && !extname(url.pathname)) return sendFile(req, res, index);
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
      res.end('not found');
    } catch (e) {
      const msg = e instanceof Error ? e.message.split('\n')[0]! : String(e);
      json(res, 502, { error: msg.slice(0, 300) });
    }
  };
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}
