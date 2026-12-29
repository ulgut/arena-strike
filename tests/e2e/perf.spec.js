import { test, expect } from '@playwright/test';
import { boot, startSolo } from './helpers.js';

// Frame budget: full frames (sim + scene + HUD + render, GPU-synced) with 16 players at 1280x720.
// CI renders on a CPU rasterizer, so there we only guard against draw-call regressions.
const BUDGET = +(process.env.PERF_BUDGET_MS || 16.7);

for (const map of process.env.CI ? ['foundry'] : ['foundry', 'canyon', 'neon']) {
  test(`performance on ${map}: frame time + draw-call budget (procedural 480 m map, streamed)`, async ({ page }) => {
    await boot(page, { map, teams: 4, teamSize: 4, diff: 'normal', quality: 'auto', target: 99 });
    await startSolo(page);
    await page.waitForTimeout(process.env.CI ? 4000 : 10000);
    const r = await page.evaluate(async (frames) => {
      const b = await window.__fps.bench(frames);
      const R = window.__fps.renderer, info = R.r.info.render;
      return { ...b, calls: info.drawCalls ?? info.calls, chunks: R.chunks.length, visibleChunks: R.chunks.filter(c => c.obj.visible).length };
    }, process.env.CI ? 20 : 120);
    console.log(map, JSON.stringify(r));
    expect(r.players).toBe(16);
    expect(r.calls).toBeLessThan(1500);                 // draw calls per frame (incl. the shadow pass)
    expect(r.visibleChunks).toBeLessThan(r.chunks);      // streaming: far chunks are not drawn
    if (!process.env.CI) expect(r.msPerFrame).toBeLessThan(BUDGET);
  });
}
