import { test, expect } from '@playwright/test';
import { boot } from './helpers.js';

test('menu loads with a graphics backend and no errors', async ({ page }) => {
  const errors = await boot(page);
  await expect(page.locator('h1')).toContainText('ARENA');
  for (const label of ['Play vs Bots', 'Online', 'Leaderboard', 'Controls']) await expect(page.getByRole('button', { name: label })).toBeVisible();
  await expect(page.getByRole('button', { name: /Split-Screen/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('setup screen: 3 maps, TDM/FFA, 2/4 teams, Easy..Insane difficulty, kill target + match length', async ({ page }) => {
  await boot(page);
  await page.locator('[data-go="setup"][data-mode="solo"]').click();
  await expect(page.locator('#map-cards .card')).toHaveCount(3);
  for (const d of ['Easy', 'Normal', 'Hard', 'Insane']) await expect(page.locator('#seg-diff').getByRole('button', { name: d })).toBeVisible();
  await expect(page.locator('#seg-teams button')).toHaveCount(2);
  await expect(page.locator('#seg-target').getByRole('button', { name: '50' })).toHaveClass(/on/);
  await expect(page.locator('#seg-time').getByRole('button', { name: '10 min' })).toHaveClass(/on/);
  await expect(page.locator('#seg-mode button')).toHaveCount(2);
});

test('controls screen: aim style, graphics quality, network settings', async ({ page }) => {
  await boot(page);
  await page.locator('[data-go="controls"]').first().click();
  await expect(page.locator('#seg-aim button')).toHaveCount(3);
  await expect(page.locator('#seg-quality button')).toHaveCount(4);
  await expect(page.locator('#net-stun')).toBeChecked();
  await page.locator('#seg-aim').getByRole('button', { name: 'Toggle' }).click();
  expect(await page.evaluate(() => localStorage.getItem('fpsg1.aim'))).toBe('toggle');
});

test('leaderboard screen renders', async ({ page }) => {
  await boot(page);
  await page.locator('[data-go="leaderboard"]').first().click();
  await expect(page.locator('#lb-table')).toBeVisible();
});
