import { test, expect } from '@playwright/test';
import { boot, startSolo } from './helpers.js';

// Frame budget: full frames (sim + scene + HUD + render, GPU-synced) with 16 players at 1280x720.
// CI renders on a CPU rasterizer, so there we only guard against draw-call regressions.
const BUDGET = +(process.env.PERF_BUDGET_MS || 16.7);

for (const map of process.env.CI ? ['foundry'] : ['foundry', 'canyon', 'neon']) {
  test(`performance on ${map}: frame time + draw-call budget`, async ({ page }) => {
    await boot(page, { map, teams: 4, teamSize: 4, diff: 'normal', quality: 'auto', target: 99 });
    await startSolo(page);
    await page.waitForTimeout(process.env.CI ? 4000 : 10000);
    const r = await page.evaluate(async (frames) => {
      const b = await window.__fps.bench(frames);
      let meshes = 0; window.__fps.renderer.scene.traverse(o => { if (o.isMesh && o.visible) meshes++; });
      return { ...b, meshes };
    }, process.env.CI ? 20 : 120);
    console.log(map, JSON.stringify(r));
    expect(r.players).toBe(16);
    expect(r.meshes).toBeLessThan(450);
    if (!process.env.CI) expect(r.msPerFrame).toBeLessThan(BUDGET);
  });
}
