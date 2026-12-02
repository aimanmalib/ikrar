// Captures for the film: the live page after real presses. Run from the repo root: node video/tangkap.mjs
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
const base = process.argv[2] ?? 'https://ikrar.sasateguh.com';
const out = new URL('./assets/shots/', import.meta.url).pathname;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
await p.goto(base + '/?lang=en');
await p.locator('.job').first().waitFor({ timeout: 30000 });
await p.waitForTimeout(1500);
await p.screenshot({ path: out + 'hero.png' });
await p.locator('.job').nth(0).screenshot({ path: out + 'job-release.png' });
await p.locator('.job').nth(1).screenshot({ path: out + 'job-refund.png' });
const log = [];
for (const i of [0, 1, 2]) {
  const c = p.locator('.case').nth(i);
  await c.getByRole('button').click();
  await c.locator('.result.refused').waitFor({ timeout: 45000 });
  log.push(await c.locator('.result').innerText());
}
await p.waitForTimeout(800);
await p.locator('#cases').screenshot({ path: out + 'cheat.png' });
await p.locator('.how-grid article').nth(1).screenshot({ path: out + 'window.png' });
writeFileSync(out + 'log.json', JSON.stringify({ at: new Date().toISOString(), base, refusals: log }, null, 2));
await b.close();
console.log(log.join('\n'));
