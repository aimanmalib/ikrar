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

  const m1 = page.locator('.case').nth(3);
  await m1.getByRole('button').click();
  await expect(m1.locator('.result')).toContainText('WrongStage', { timeout: 45_000 });
  await expect(m1.locator('.why a')).toHaveAttribute('href', /0x093e99c4.*\?network=testnet$/);

  const noScroll = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(noScroll, 'no horizontal scroll').toBe(true);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-full.png`, fullPage: true });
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
