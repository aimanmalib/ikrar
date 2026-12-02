// Captures for the film: the live site after real presses. Run from the repo root: node video/tangkap.mjs [base]
// It presses "Run a job now" once (one real testnet job), "Try to steal it" once, the signature check once and three
// "Try to cheat it" buttons, and records what each returned in assets/shots/log.json.
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
const base = process.argv[2] ?? 'https://ikrar.sasateguh.com';
const out = new URL('./assets/shots/', import.meta.url).pathname;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
const log = { at: new Date().toISOString(), base };
await p.goto(base + '/?lang=en');
await p.locator('.job').first().waitFor({ timeout: 30000 });
await p.waitForTimeout(1500);
await p.screenshot({ path: out + 'hero.png' });
await p.locator('.job').nth(1).screenshot({ path: out + 'job-refund.png' });

await p.locator('#run-btn').click();
await p.locator('#run-status.done, #run-status.failed').waitFor({ timeout: 150000 });
log.run = await p.locator('#run-status').innerText();
log.runTx = await p.locator('#run-steps a').evaluateAll((as) => as.map((a) => a.href));
await p.locator('#run .run-box').screenshot({ path: out + 'run.png' });

await p.locator('#steal-btn').click();
await p.locator('#steal-status.done, #steal-status.failed').waitFor({ timeout: 90000 });
log.steal = await p.locator('#steal-status').innerText();
await p.locator('#steal .run-box').screenshot({ path: out + 'steal.png' });

await p.locator('#verify-btn').click();
await p.locator('#verify-status.done, #verify-status.failed').waitFor({ timeout: 60000 });
log.verify = await p.locator('#verify-status').innerText();
await p.locator('#verify .run-box').screenshot({ path: out + 'verify.png' });

log.cheat = [];
for (const i of [0, 2, 4]) {
  const c = p.locator('.case').nth(i);
  await c.getByRole('button').click();
  await c.locator('.result.refused').waitFor({ timeout: 45000 });
  log.cheat.push(await c.locator('.result').innerText());
}
await p.waitForTimeout(800);
await p.locator('#cases').screenshot({ path: out + 'cheat.png' });
await p.locator('.how-grid article').nth(1).screenshot({ path: out + 'window.png' });
writeFileSync(out + 'log.json', JSON.stringify(log, null, 2));
await b.close();
console.log(JSON.stringify(log, null, 1).slice(0, 1200));
