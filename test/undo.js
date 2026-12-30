/* 在动画途中随时悔棋，画面必须与重新载入存档后的画面完全一致：node test/undo.js <np> [次数] */
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
const np = process.argv[2] || '2', N = +(process.argv[3] || 12), file = 'file://' + path.join(__dirname, '../dist/index.html');
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1200, height: 820 } }), errs = [];
  p.on('pageerror', e => errs.push(e.stack));
  await p.route(file, r => r.fulfill({ body: fs.readFileSync(path.join(__dirname, '../dist/index.html'), 'utf8').replace(/ms: \d+ \}/g, 'ms: 30 }').replace(/gap: 520/, 'gap: 60'), contentType: 'text/html; charset=utf-8' }));
  const mine = () => p.waitForFunction(() => !document.querySelector('#bHint').disabled && !document.querySelector('#acts').hidden, null, { timeout: 20000 });
  const men = () => p.evaluate(() => [...document.querySelectorAll('.man')].map((m, i) => [m.getAttribute('class').match(/c\d/)[0], m.style.display === 'none' ? '-' : m.getAttribute('transform')].join(' ')).sort().join('\n'));
  await p.goto(file); await p.waitForTimeout(200);
  await p.click(`#oNp button[data-v="${np}"]`); await p.click('#bGo'); await p.waitForTimeout(900);
  let undone = 0;
  for (let k = 0; k < N; k++) {
    for (let q = 0; q < (k % 3) + 1; q++) { // 先正常走几步
      await mine(); await p.click('#bHint'); await p.waitForFunction(() => document.querySelector('#over .tip') && !document.querySelector('#bHint').disabled);
      const to = await p.evaluate(() => { const d = document.querySelector('#over .tip').getAttribute('d').match(/-?[\d.]+/g).map(Number), m = document.querySelector('#svg').getScreenCTM(); return [d[d.length - 2] * m.a + m.e, d[d.length - 1] * m.d + m.f]; });
      await p.mouse.click(...to);
    }
    await p.waitForTimeout(40 + k * 53 % 520); // 落在动画、思考、爆炸的不同时刻
    if (await p.evaluate(() => document.querySelector('#dEnd').open || document.querySelector('#dAsk').open)) break;
    if (await p.isDisabled('#bUndo')) continue;
    await p.click('#bUndo'); undone++;
    await p.waitForTimeout(650);
    const a = await men();
    await p.goto(file); await p.waitForTimeout(150);
    if (!await p.isVisible('#bResume')) { await p.click('#bGo'); await p.waitForTimeout(900); continue; } // 已退回开局，没有存档
    await p.click('#bResume'); await p.waitForTimeout(250);
    const c = await men();
    if (a !== c) { const x = a.split('\n'), y = c.split('\n'); errs.push(`第 ${k} 次悔棋后画面不一致：` + x.filter(t => !y.includes(t)).join('；')); }
  }
  console.log(JSON.stringify({ np, undone, errs }));
  await b.close(); process.exit(errs.length || !undone ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
