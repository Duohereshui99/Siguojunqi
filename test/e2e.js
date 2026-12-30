/* 真实浏览器里从头到尾下完整局：node test/e2e.js <np> <vis> <foe> [phone|wide]
 * 像真人一样操作：点「提示」看建议 → 点目标格；随机穿插悔棋、查看暗子情报、刷新后续局
 * RANDOM=1 我方乱走（用来走到「我方出局、观战到底」）；NOWORKER=1 模拟后台线程不可用 */
const { chromium } = require('playwright');
const path = require('path');
const [np, vis, foe, phone] = [process.argv[2] || '4', process.argv[3] || 'dark', process.argv[4] || '1', process.argv[5]];
const out = process.env.SHOTS || '', wild = !!process.env.RANDOM, noWorker = !!process.env.NOWORKER;
(async () => {
  const b = await chromium.launch(), errs = [];
  const c = await b.newContext(phone ? { viewport: phone === 'wide' ? { width: 844, height: 390 } : { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1360, height: 860 } });
  const p = await c.newPage();
  if (noWorker) await p.addInitScript(() => { window.Worker = function () { throw new Error('此环境不允许后台线程'); }; });
  p.on('pageerror', e => errs.push(e.stack)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  const file = 'file://' + path.join(__dirname, '../dist/index.html');
  await p.route(file, async r => { // 只为测试提速：缩短思考与动画
    const h = require('fs').readFileSync(path.join(__dirname, '../dist/index.html'), 'utf8').replace(/ms: \d+ \}/g, 'ms: 40 }').replace(/gap: \d+, k: [\d.]+/g, 'gap: 0, k: 0.03').replace('await wait(900)', 'await wait(10)');
    r.fulfill({ body: h, contentType: 'text/html; charset=utf-8' });
  });
  const boot = async () => { await p.goto(file); await p.waitForTimeout(250); };
  await boot();
  await p.click(`#oNp button[data-v="${np}"]`); await p.click(`#oVis button[data-v="${vis}"]`); await p.click(`#oFoe button[data-v="${foe}"]`);
  await p.click('#bGo'); await p.waitForTimeout(900);
  const tag = `${np}${vis}${foe}${phone ? phone[0] : ''}${wild ? 'r' : ''}${noWorker ? 'n' : ''}`;
  let turns = 0, undo = 0, info = 0, resumed = 0, watch = 0;
  const t0 = Date.now(), press = (x, y) => phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y);
  while (Date.now() - t0 < 200000) {
    const st = await p.waitForFunction(() => {
      if (document.querySelector('#dEnd').open) return 'end';
      if (document.querySelector('#dAsk').open) return 'ask';
      return !document.querySelector('#bHint').disabled && !document.querySelector('#acts').hidden ? 'me' : false;
    }, null, { timeout: 60000 }).then(h => h.jsonValue());
    if (st === 'end') break;
    if (st === 'ask') { await p.click('#askB button:first-child'); watch++; continue; }
    turns++;
    const stale = await p.evaluate(() => { const t = document.querySelector('#sayB').textContent; return !t ? '状态栏是空的' : /^建议用/.test(t) && !document.querySelector('#over .tip') ? '虚线没了，提示文字还在：' + t : ''; });
    if (stale && !errs.includes(stale)) errs.push(stale);
    if (turns === 6 && !resumed) { // 刷新页面，从存档继续
      const before = await p.locator('#log li').count();
      await boot(); await p.click('#bResume'); resumed++; await p.waitForTimeout(150);
      if (await p.locator('#log li').count() !== before) errs.push('续局后战报数量不一致');
      continue;
    }
    if (wild) { // 随机点一枚能动的棋子，再随机点一个落点；与真人一样只靠画面
      const box = sel => p.evaluate(q => { const e = [...document.querySelectorAll(q)].filter(m => m.style.display !== 'none'); if (!e.length) return null; const r = e[(Math.random() * e.length) | 0].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, sel);
      let go = null;
      for (let k = 0; k < 60 && !go; k++) { await p.keyboard.press('Escape'); await press(...await box('.man.c0')); go = await box('#over .aim, #over .hit'); }
      if (!go) { errs.push('找不到可走的棋子'); break; }
      await press(...go); await p.waitForTimeout(15); continue;
    }
    if (turns % 17 === 0 && undo < 3) { await p.click('#bUndo'); undo++; continue; }
    await p.click('#bHint');
    await p.waitForFunction(() => document.querySelector('#over .tip') && !document.querySelector('#bHint').disabled, null, { timeout: 20000 });
    const pt = await p.evaluate(() => {
      const d = document.querySelector('#over .tip').getAttribute('d').match(/-?[\d.]+/g).map(Number), m = document.querySelector('#svg').getScreenCTM();
      const s = (x, y) => [x * m.a + m.e, y * m.d + m.f];
      return { to: s(d[d.length - 2], d[d.length - 1]) };
    });
    if (out && turns === 8) await p.screenshot({ path: `${out}/${tag}-hint.png` });
    if (vis !== 'open' && turns % 11 === 3) { // 看一枚暗子的情报并做标记
      await p.keyboard.press('Escape');
      const q = await p.evaluate(() => { const e = [...document.querySelectorAll('.man.dn')].filter(m => m.style.display !== 'none' && m.getBoundingClientRect().top > 0); if (!e.length) return null; const r = e[e.length >> 1].querySelector('.fr').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
      if (!q) continue;
      await press(...q);
      await p.waitForSelector('#info:not([hidden])', { timeout: 3000 });
      await p.waitForTimeout(320); // 弹出后要稳稳留在屏幕上，不能被余波点掉
      if (await p.isHidden('#info')) errs.push('情报框自己关掉了');
      const sum = await p.evaluate(() => [...document.querySelectorAll('#info .odds em')].length);
      if (!sum) errs.push('情报为空');
      if (out && !info) await p.screenshot({ path: `${out}/${tag}-info.png` });
      await p.click('#marks button[data-t="9"]'); info++;
      continue;
    }
    await press(...pt.to);
    await p.waitForTimeout(15);
  }
  const end = await p.evaluate(() => ({ t: document.querySelector('#endT').textContent, p: document.querySelector('#endP').textContent, stat: document.querySelector('#stat').innerText.replace(/\s+/g, ' ') }));
  if (out) await p.screenshot({ path: `${out}/${tag}-end.png` });
  if (!/本机战绩：(1 胜 0 负|0 胜 1 负|0 胜 0 负 1 和)$/.test(await p.textContent('#endR'))) errs.push('战绩不对：' + await p.textContent('#endR'));
  // 复盘
  await p.click('#eReplay'); await p.waitForTimeout(100);
  const s0 = await p.textContent('#sayA');
  for (let i = 0; i < 5; i++) await p.click('#rNext');
  const s5 = await p.textContent('#sayA');
  await p.click('#rPlay'); await p.waitForTimeout(1200); await p.click('#rPlay');
  const up = await p.evaluate(() => [...document.querySelectorAll('.man')].filter(m => m.style.display !== 'none' && m.classList.contains('dn')).length);
  if (up) errs.push('复盘时仍有暗子 ' + up);
  if (await p.evaluate(() => /一子/.test(document.querySelector('#log').textContent))) errs.push('终局战报仍有未写明的兵种');
  if (await p.locator('#log li button').count()) { // 点战报跳到对应一步
    const b0 = p.locator('#log li button').last(), n = await b0.locator('em').textContent();
    await b0.click();
    if (!(await p.textContent('#sayA')).startsWith(`第 ${n} /`)) errs.push('战报跳转不对');
  }
  if (out) await p.screenshot({ path: `${out}/${tag}-replay.png` });
  await p.click('#rExit'); await p.waitForTimeout(700);
  if (!await p.isVisible('#bGo')) errs.push('未回到布阵');
  if (!await p.isVisible('#foeNote')) errs.push('布阵页没有显示战绩');
  console.log(JSON.stringify({ tag, turns, undo, info, resumed, watch, end, s0, s5, sec: ((Date.now() - t0) / 1000).toFixed(0), errs }));
  await b.close();
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(process.argv.slice(2).join(' '), e); process.exit(2); });
