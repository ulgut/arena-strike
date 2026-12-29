import { test, expect } from '@playwright/test';
import { boot, GPU, RENDER_Q } from './helpers.js';

const local = url => url.replace(/^https?:\/\/[^/]+/, '').replace('/#', `/?gpu=${GPU}${RENDER_Q}#`);

// Lazer-style flow: host creates an INVITE link, the friend opens it and gets a REPLY link, the host clicks the reply.
for (const variant of ['host clicks the reply right away', 'host clicks the reply 20s later'])
test(`online (${variant}): invite -> friend opens it -> reply -> host clicks it -> match with replicated movement + shooting`, async ({ browser }) => {
  const hctx = await browser.newContext(), cctx = await browser.newContext();
  const host = await hctx.newPage();
  await boot(host, { name: 'Hosty' });
  await host.locator('[data-go="online"]').first().click(); await host.locator('#btn-host').click();
  await host.locator('#lobby-invite .inv-create').click();
  await expect(host.locator('#lobby-invite .inv-link')).toHaveValue(/#j=/);
  const invite = await host.locator('#lobby-invite .inv-link').inputValue();
  expect(invite.length).toBeLessThan(260);

  // the friend opens the invite link -> their reply link appears
  const cli = await cctx.newPage();
  await cli.addInitScript(() => { if (!sessionStorage.getItem('b')) { sessionStorage.setItem('b', 1); localStorage.setItem('fpsg1.name1', 'Joiner'); } });
  await cli.goto(local(invite));
  await expect(cli.locator('#join-code-out')).toHaveValue(/#r=/, { timeout: 90_000 });
  const reply = await cli.locator('#join-code-out').inputValue();
  if (variant.includes('20s')) await host.waitForTimeout(20_000);

  // the host clicks the reply link: a new tab in the host's browser delivers it to the lobby tab
  const h2 = await hctx.newPage(); await h2.goto(local(reply));
  await expect(host.locator('#lobby-teams')).toContainText('Joiner', { timeout: 90_000 });
  await expect(cli.locator('#lobby-teams')).toContainText('Hosty', { timeout: 30_000 });
  await h2.close();

  await host.locator('#lobby-start').click();
  await cli.locator('#ctp-resume').click(); await host.locator('#ctp-resume').click();
  await expect.poll(() => cli.evaluate(() => window.__fps.session && window.__fps.session.snaps.length), { timeout: 30_000 }).toBeGreaterThan(5);
  // both machines generated the identical procedural map from the shared seed + size
  const hostMap = await host.evaluate(() => { const m = window.__fps.session.game.map; return { key: m.key, boxes: m.boxes.length, b7: JSON.stringify(m.boxes[7]) }; });
  const cliMap = await cli.evaluate(() => { const m = window.__fps.session.map; return { key: m.key, boxes: m.boxes.length, b7: JSON.stringify(m.boxes[7]) }; });
  expect(cliMap).toEqual(hostMap);

  await cli.evaluate(() => { const s = window.__fps.session, me = s.me; delete me.heli; Object.assign(me, { drop: null, ride: null, alive: true, y: s.world.groundBelow(me.x, 200, me.z), onGround: true }); });
  await host.evaluate(() => { const g = window.__fps.session.game; const p = [...g.players.values()].find(q => q.name === 'Joiner'); window.__shots = 0; const o = g.drainEvents.bind(g); g.drainEvents = () => { const e = o(); window.__shots += e.filter(x => x.type === 'shot' && x.s === p.id).length; return e; }; });
  const before = await host.evaluate(() => { const p = [...window.__fps.session.game.players.values()].find(q => q.name === 'Joiner'); return { x: p.x, z: p.z }; });
  await cli.keyboard.down('KeyW'); await cli.waitForTimeout(process.env.CI ? 5000 : 1500); await cli.keyboard.up('KeyW');
  await cli.keyboard.down('KeyF'); await cli.waitForTimeout(800); await cli.keyboard.up('KeyF');
  await expect.poll(() => host.evaluate((b) => { const p = [...window.__fps.session.game.players.values()].find(q => q.name === 'Joiner'); return Math.hypot(p.x - b.x, p.z - b.z); }, before)).toBeGreaterThan(1);
  await expect.poll(() => host.evaluate(() => window.__shots)).toBeGreaterThan(0);
  await hctx.close(); await cctx.close();
});
