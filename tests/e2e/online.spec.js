import { test, expect } from '@playwright/test';
import { boot, GPU, RENDER_Q } from './helpers.js';

for (const variant of ['chrome-to-chrome', 'joiner ignores derived ICE credentials', 'joiner entered LAN IP']) test(`online (${variant}): join link -> host clicks it -> reply link -> joiner clicks it -> match with replicated movement + shooting`, async ({ browser }) => {
  const hctx = await browser.newContext(), cctx = await browser.newContext();
  const host = await hctx.newPage(), cli = await cctx.newPage();
  await boot(host, { name: 'Hosty' }); await boot(cli, { name: 'Joiner', noderive: variant.includes('ignores') });
  if (variant.includes('LAN')) await cli.evaluate(() => localStorage.setItem('fpsg1.lanip', '127.0.0.1'.replace('127.0.0.1', '192.168.1.200')));
  await host.locator('[data-go="online"]').first().click(); await host.locator('#btn-host').click();
  await cli.locator('[data-go="online"]').first().click(); await cli.locator('#btn-make-join').click();
  await expect(cli.locator('#join-code-out')).toHaveValue(/#j=/);
  const joinLink = await cli.locator('#join-code-out').inputValue();
  expect(joinLink.length).toBeLessThan(260);
  // host "clicks" the link: new tab in the host's browser delivers it to the open lobby
  const h2 = await hctx.newPage(); await h2.goto(joinLink.replace(/^https?:\/\/[^/]+/, '').replace('/#', `/?gpu=${GPU}${RENDER_Q}#`));
  await expect(host.locator('#lobby-invite .inv-reply')).toHaveValue(/#r=/, { timeout: 90_000 });
  const reply = await host.locator('#lobby-invite .inv-reply').inputValue();
  const c2 = await cctx.newPage(); await c2.goto(reply.replace(/^https?:\/\/[^/]+/, '').replace('/#', `/?gpu=${GPU}${RENDER_Q}#`));
  await expect(host.locator('#lobby-teams')).toContainText('Joiner', { timeout: 90_000 });
  await expect(cli.locator('#lobby-teams')).toContainText('Hosty');
  await h2.close(); await c2.close();

  await host.locator('#lobby-start').click();
  await cli.locator('#ctp-resume').click(); await host.locator('#ctp-resume').click();
  await expect.poll(() => cli.evaluate(() => window.__fps.session && window.__fps.session.snaps.length), { timeout: 30_000 }).toBeGreaterThan(5);

  // land the joiner, then move + shoot; the host must see both
  await cli.evaluate(() => { const s = window.__fps.session, me = s.me; Object.assign(me, { drop: null, alive: true, y: s.world.groundBelow(me.x, 200, me.z), onGround: true }); });
  await host.evaluate(() => { const g = window.__fps.session.game; const p = [...g.players.values()].find(q => q.name === 'Joiner'); window.__shots = 0; const o = g.drainEvents.bind(g); g.drainEvents = () => { const e = o(); window.__shots += e.filter(x => x.type === 'shot' && x.s === p.id).length; return e; }; });
  const before = await host.evaluate(() => { const p = [...window.__fps.session.game.players.values()].find(q => q.name === 'Joiner'); return { x: p.x, z: p.z }; });
  await cli.keyboard.down('KeyW'); await cli.waitForTimeout(process.env.CI ? 5000 : 1500); await cli.keyboard.up('KeyW');
  await cli.keyboard.down('KeyF'); await cli.waitForTimeout(800); await cli.keyboard.up('KeyF');
  await expect.poll(() => host.evaluate((b) => { const p = [...window.__fps.session.game.players.values()].find(q => q.name === 'Joiner'); return Math.hypot(p.x - b.x, p.z - b.z); }, before)).toBeGreaterThan(1);
  await expect.poll(() => host.evaluate(() => window.__shots)).toBeGreaterThan(0);
  await hctx.close(); await cctx.close();
});
