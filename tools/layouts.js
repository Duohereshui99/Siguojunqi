/* 比较各阵型的实战胜率：node tools/layouts.js <np> [秒数]，双方都用「困难」水平、阵型随机抽取 */
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const path = require('path');
for (const f of ['engine', 'infer', 'ai']) require(path.join(process.env.JQ_SRC || path.join(__dirname, '../src'), f + '.js'));
const J = JQ, F = J.FORMATIONS;
if (!isMainThread) {
  const { np, sec, seed } = workerData, rng = J.makeRng(seed), t0 = Date.now(), n = F.map(() => [0, 0]);
  while (Date.now() - t0 < sec * 1000) {
    const f = Array.from({ length: np }, () => (rng() * F.length) | 0);
    const g = new J.Game({ np, vis: 'dark', first: (rng() * np) | 0, layouts: f.map(k => J.shuffleLayout(rng() < 0.5 ? F[k].types : J.mirrorLayout(F[k].types), rng, 2 + ((rng() * 5) | 0))) });
    while (!g.over && g.ply < 2000) { const r = J.think(g.observe(g.turn), { ...J.LEVELS[3], samples: 10 }, (rng() * 1e9) | 0); g.play(r.from, r.to); }
    const w = g.over ? g.over.winner : -1;
    f.forEach((k, p) => { n[k][0]++; n[k][1] += w < 0 ? 0.5 : w === g.team(p) ? 1 : 0; });
  }
  parentPort.postMessage(n);
} else {
  const np = +process.argv[2] || 2, sec = +process.argv[3] || 50, T = +(process.env.THREADS || 4), tot = F.map(() => [0, 0]);
  let live = T;
  for (let t = 0; t < T; t++) new Worker(__filename, { workerData: { np, sec, seed: 31 + t * 977 + np } }).on('message', n => {
    n.forEach((x, k) => { tot[k][0] += x[0]; tot[k][1] += x[1]; });
    if (--live === 0) {
      F.map((f, k) => [f.name, ...tot[k]]).sort((a, b) => b[2] / b[1] - a[2] / a[1]).forEach(([name, n, w]) => console.log(name.padEnd(8, '　'), (100 * w / n).toFixed(1) + '%', '±' + (50 / Math.sqrt(n)).toFixed(1), n + '次'));
    }
  }).on('error', e => { console.error(e); process.exit(1); });
}
