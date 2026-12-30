import { test, expect } from '@playwright/test';
import { boot, startSolo, land, recordEvents, events } from './helpers.js';

test('streak tech: recon UAV, attack drone, airstrike, then a nuke ends the match + leaderboard', async ({ page }) => {
  const errors = await boot(page, { teamSize: 3 });
  await startSolo(page);
  await land(page, [5, 5]);
  await recordEvents(page);
  await page.evaluate(async () => {
    const { streakReward } = await import('./src/sim/gadgets.js');
    const s = window.__fps.session, g = s.game, p = g.players.get(s.localIds[0]);
    streakReward(g, p, 'uav'); streakReward(g, p, 'drone'); streakReward(g, p, 'airstrike');
  });
  await expect.poll(() => page.evaluate(() => { const s = window.__fps.session; return s.game.revealedFor(s.game.players.get(s.localIds[0]).team).size; })).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => window.__fps.session.game.ents.map(e => e[0]).join(''))).toContain('d');
  await expect.poll(async () => (await events(page, 'boom')).filter(e => e.w === 'airstrike').length, { timeout: 30_000 }).toBeGreaterThanOrEqual(7);

  await page.evaluate(async () => {
    const { streakReward } = await import('./src/sim/gadgets.js');
    const s = window.__fps.session; streakReward(s.game, s.game.players.get(s.localIds[0]), 'nuke');
  });
  await expect(page.locator('#nukebar')).toBeVisible();
  // the win plays the extraction cinematic first: wait for its Skip button, skip it (Enter), then the end screen
  await expect.poll(() => page.evaluate(() => window.__fps.session.game.over), { timeout: 40_000 }).toBe(true);
  await expect(page.locator('.vic-skip')).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Enter');
  await expect(page.locator('#scr-end')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#end-title')).toContainText('wins');
  const board = await page.evaluate(() => JSON.parse(localStorage.getItem('fpsg1.leaderboard') || '{}'));
  expect(board.Tester.games).toBe(1);
  expect(errors).toEqual([]);
});

test('dual wield goes to the top fragger 5 kills from the end', async ({ page }) => {
  await boot(page, { target: 10 });
  await startSolo(page);
  await land(page, [5, 5]);
  await page.evaluate(() => {
    const s = window.__fps.session, g = s.game, p = g.players.get(s.localIds[0]);
    p.kills = 6; g.teamScores[p.team] = 5; g.updateDual();
  });
  await expect(page.locator('.powers').getByText('DUAL WIELD')).toBeVisible();
});
