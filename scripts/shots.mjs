// Brand and README images: logo, cover (16:9), Open Graph card, and screenshots of the live page after a real
// refusal. Run: node scripts/shots.mjs [base-url]
import { chromium, webkit, devices } from '@playwright/test';
import { readFileSync } from 'node:fs';
const base = process.argv[2] ?? 'https://ikrar.sasateguh.com';
const root = new URL('..', import.meta.url).pathname;

const cb = await chromium.launch();
const p = await cb.newPage({ viewport: { width: 512, height: 512 } });
await p.setContent(`<body style="margin:0;background:transparent">${readFileSync(root + 'web/icon.svg', 'utf8').replace('<svg ', '<svg width="512" height="512" ')}</body>`);
await p.screenshot({ path: root + 'brand/logo-512.png', omitBackground: true, clip: { x: 0, y: 0, width: 512, height: 512 } });

const c = await cb.newPage({ viewport: { width: 1920, height: 1080 } });
await c.goto('file://' + root + 'scripts/cover.html');
await c.waitForTimeout(1500);
await c.screenshot({ path: root + 'brand/ikrar-cover.png' });
const o = await cb.newPage({ viewport: { width: 1920, height: 1008 }, deviceScaleFactor: 0.625 });
await o.goto('file://' + root + 'scripts/cover.html');
await o.waitForTimeout(1500);
await o.screenshot({ path: root + 'web/og.png', type: 'png' });

async function shoot(page, file, scroll) {
  await page.goto(base + '/?lang=en');
  await page.locator('.job').first().waitFor({ timeout: 30000 });
  const forged = page.locator('.case').first();
  await forged.getByRole('button').click();
  await forged.locator('.result.refused').waitFor({ timeout: 45000 });
  if (scroll) await page.locator(scroll).scrollIntoViewIfNeeded();
  else await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(800);
  await page.screenshot({ path: file });
}
const d = await cb.newPage({ viewport: { width: 1366, height: 860 } });
await shoot(d, root + 'docs/images/screenshot-desktop.png');
const d2 = await cb.newPage({ viewport: { width: 1366, height: 860 } });
await shoot(d2, root + 'docs/images/screenshot-cheat.png', '#cheat');
await cb.close();
const wb = await webkit.launch();
const m = await wb.newPage({ ...devices['iPhone 13'] });
await shoot(m, root + 'docs/images/screenshot-mobile.png');
await wb.close();
console.log('ok');
