/* 真实浏览器里自己布阵：node test/setup.js <np> [phone|wide]
 * 只看画面操作：点两枚互换、点到不能换的不换、鼠标拖动、存为我的阵型、刷新后保留、开战后棋子就在摆好的位置 */
const { chromium } = require('playwright');
const path = require('path');
const [np, phone] = [process.argv[2] || '4', process.argv[3]], out = process.env.SHOTS || '';
(async () => {
  const b = await chromium.launch(), errs = [], ok = (c, t) => { if (!c) errs.push(t); };
  const c = await b.newContext(phone ? { viewport: phone === 'wide' ? { width: 844, height: 390 } : { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1360, height: 860 } });
  const p = await c.newPage(), file = 'file://' + path.join(__dirname, '../dist/index.html');
  p.on('pageerror', e => errs.push(e.stack)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  const press = q => phone ? p.touchscreen.tap(q.x, q.y) : p.mouse.click(q.x, q.y);
  const men = () => p.evaluate(() => [...document.querySelectorAll('.man.c0')].filter(m => m.style.display !== 'none').map(m => {
    const r = m.querySelector('.sd').getBoundingClientRect(); // 底影不随选中抬高，拿来定位
    return { t: m.querySelector('.t2').textContent, x: r.x + r.width / 2, y: r.y + r.height / 2, dim: m.classList.contains('dim'), sel: m.classList.contains('sel') };
  }).sort((a, z) => Math.abs(a.y - z.y) > 8 ? a.y - z.y : a.x - z.x));
  const names = async () => (await men()).map(m => m.t).join(' ');
  const tip = () => p.textContent('#tip');
  await p.goto(file); await p.waitForTimeout(250);
  await p.click(`#oNp button[data-v="${np}"]`); await p.waitForTimeout(650); await p.evaluate(() => scrollTo(0, 0));
  ok((await men()).length === 25, '布阵时应有 25 枚棋子');
  const box = await p.evaluate(() => { const t = document.querySelector('#tip').getBoundingClientRect(), b = document.querySelector('#board').getBoundingClientRect(), f = Math.min(...[...document.querySelectorAll('.man.c0')].map(m => m.querySelector('.lift').getBoundingClientRect().top)); return { t: t.top, b: t.bottom, l: t.left, r: t.right, bl: b.left, br: b.right, front: f, h: innerHeight }; });
  ok(box.t >= 0 && box.b <= box.h && box.l >= box.bl && box.r <= box.br, '布阵提示不在首屏棋盘内 ' + JSON.stringify(box));
  ok(box.b <= box.front + 1, '布阵提示挡住了前线棋子 ' + JSON.stringify(box));
  if (out) await p.screenshot({ path: `${out}/setup${np}${phone ? phone[0] : ''}.png` });
  const t0 = await tip();
  // 点两枚互换
  let a = await men(); const i = a.findIndex(m => m.t === '司令'), j = a.findIndex(m => m.t === '营长');
  await press(a[i]); await p.waitForTimeout(150);
  ok((await men()).filter(m => m.sel).length === 1, '点一枚后应显示选中'); ok(await tip() !== t0, '选中后提示没有变化');
  if (out) await p.screenshot({ path: `${out}/setup${np}${phone ? phone[0] : ''}-sel.png` });
  await press(a[j]); await p.waitForTimeout(150);
  let n = await men(); ok(n[i].t === '营长' && n[j].t === '司令', '两枚没有互换'); ok(n.filter((m, k) => m.t !== a[k].t).length === 2, '动了别的棋子');
  // 军旗只能和另一个大本营互换；点变淡的棋子不会互换
  a = await men(); const f = a.findIndex(m => m.t === '军旗'); await press(a[f]); await p.waitForTimeout(150);
  n = await men(); ok(n.filter(m => !m.dim && !m.sel).length === 1, '军旗应只有一个可换位置');
  const before = await names(); await press(a[0]); await p.waitForTimeout(150); ok(await names() === before, '军旗被换到了不合法的位置');
  await p.keyboard.press('Escape');
  // 鼠标拖动
  if (!phone) {
    a = await men(); const x = a.findIndex(m => m.t === '军长'), y = a.findIndex(m => m.t === '排长');
    await p.mouse.move(a[x].x, a[x].y); await p.mouse.down(); await p.mouse.move((a[x].x + a[y].x) / 2, (a[x].y + a[y].y) / 2, { steps: 4 }); await p.mouse.move(a[y].x, a[y].y, { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(150);
    n = await men(); ok(n[x].t === '排长' && n[y].t === '军长', '拖动没有互换');
  }
  await p.locator('#oForm button', { hasText: '存为我的阵型' }).click(); ok(await p.locator('#oForm button.on', { hasText: '我的阵型' }).count() === 1, '没有存成我的阵型');
  // 换成现成阵型再切回来；刷新后保留；开战后位置一致
  const mine = await names();
  await p.locator('#oForm button', { hasText: '快攻' }).click(); ok(await names() !== mine, '现成阵型没有生效');
  await p.locator('#oForm button', { hasText: '我的阵型' }).first().click(); ok(await names() === mine, '切回我的阵型不对');
  await p.goto(file); await p.waitForTimeout(700); ok(await names() === mine, '刷新后布阵丢失');
  await p.click('#bGo'); await p.waitForTimeout(1300); ok(await names() === mine, '开战后棋子不在摆好的位置'); ok(!await p.isVisible('#tip'), '开战后提示没有收起');
  console.log(JSON.stringify({ np, phone, errs }));
  await b.close(); process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(process.argv.slice(2).join(' '), e); process.exit(2); });
