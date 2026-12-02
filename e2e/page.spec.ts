import { expect, test } from '@playwright/test';

test('the page shows the jobs from the chain and a cheat attempt is refused', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?lang=en');
  await expect(page.locator('h1')).toContainText('Pay the solar installer');
  await expect(page.locator('.job')).toHaveCount(2, { timeout: 30_000 });
  await expect(page.locator('.job').first()).toContainText('Released to the installer');
  await expect(page.locator('.job').nth(1)).toContainText('Refunded to the homeowner');
  await expect(page.locator('#digits b')).toHaveCount(5);
  await expect(page.locator('.job a').first()).toHaveAttribute('href', /\/tx\/0x[0-9a-f]{64}\?network=testnet$/);
  await expect(page.locator('#win-refused li')).toHaveCount(2);

  const forged = page.locator('.case').first();
  await forged.getByRole('button').click();
  await expect(forged.locator('.result')).toContainText('BadSignature', { timeout: 45_000 });
  await expect(forged.locator('.why')).toContainText('pqcVerify');
  await expect(page.locator('#hostile')).toContainText('575 hostile calls against the live contract, 0 accepted');

  const m1 = page.locator('.case').nth(3);
  await m1.getByRole('button').click();
  await expect(m1.locator('.result')).toContainText('WrongStage', { timeout: 45_000 });
  await expect(m1.locator('.why a')).toHaveAttribute('href', /0x093e99c4.*\?network=testnet$/);

  const noScroll = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(noScroll, 'no horizontal scroll').toBe(true);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-full.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test('Bahasa Melayu switch also translates results already on the page', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
  await page.goto('/?lang=en');
  const first = page.locator('.case').first();
  await first.getByRole('button').click();
  await expect(first.locator('.result')).toContainText('Refused by the contract', { timeout: 45_000 });
  await page.locator('#lang').click();
  await expect(first.locator('.result')).toContainText('Ditolak oleh kontrak');
  await expect(first.locator('.why')).toContainText('Kenapa');
  await expect(page.locator('.job .meta').first()).toContainText('kerja #');
  await page.locator('#lang').click();
  expect(errors).toEqual([]);
});

test('Bahasa Melayu switch changes the text and survives a reload', async ({ page }) => {
  await page.goto('/?lang=en');
  await page.locator('#lang').click();
  await expect(page.locator('h1')).toContainText('Bayar pemasang solar');
  await page.reload();
  await expect(page.locator('h1')).toContainText('Bayar pemasang solar');
  await page.locator('#lang').click();
});

test('a visitor runs a job end to end on the testnet and sees every transaction', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone13-webkit', 'one real run per pass: WebKit on iPhone 13');
  test.setTimeout(150_000);
  await page.goto('/?lang=en#run');
  const btn = page.locator('#run-btn');
  await expect(btn).toBeEnabled({ timeout: 30_000 });
  await btn.click();
  const status = page.locator('#run-status');
  await expect(status).toContainText(/Released\. Job #\d+ paid the installer in full|runs per hour/, { timeout: 120_000 });
  if (/runs per hour/.test(await status.innerText())) test.skip(true, 'hourly limit for this address reached; the limit itself is covered by test/run.test.ts');
  const steps = page.locator('#run-steps li');
  await expect(steps).toHaveCount(5);
  await expect(page.locator('#run-steps li.wait')).toHaveCount(0);
  await expect(steps.nth(4)).toContainText('ML-DSA-87 signature, 4,627 bytes, meter');
  await expect(steps.nth(4).locator('a')).toHaveAttribute('href', /\/tx\/0x[0-9a-f]{64}\?network=testnet$/);
  await page.locator('#run').screenshot({ path: `test-results/shots/${info.project.name}-run.png` });
});

test('the classical key alone cannot take the deposit', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.goto('/?lang=en#steal');
  const btn = page.locator('#steal-btn');
  await expect(btn).toBeEnabled({ timeout: 30_000 });
  await btn.click();
  await expect(page.locator('#steal-status')).toContainText(/Nothing moved|too many drills|a drill is running/, { timeout: 90_000 });
  if (!/Nothing moved/.test(await page.locator('#steal-status').innerText())) test.skip(true, 'rate limit for this address; covered by the server');
  await expect(page.locator('#steal-attempts .verdict')).toHaveCount(4);
  await expect(page.locator('#steal-attempts .verdict.ok')).toHaveCount(0);
  await expect(page.locator('#steal-attempts')).toContainText('hybrid');
  await expect(page.locator('#steal-attempts .why')).toHaveCount(4);
  await expect(page.locator('#steal-attempts')).toContainText('NotPastDeadline');
  await page.locator('#steal').screenshot({ path: `test-results/shots/${info.project.name}-steal.png` });
});

test('every recorded signature checks again in the browser with @qorechain/pqc, and an altered copy fails', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?lang=en#verify');
  await page.locator('#verify-btn').click();
  await expect(page.locator('#verify-status')).toContainText(/(\d+) of \1 signatures are valid/, { timeout: 60_000 });
  await expect(page.locator('#verify-list .verdict.ok')).toHaveCount(await page.locator('#verify-list li').count());
  await expect(page.locator('#verify-list')).not.toContainText('unexpected');
});
