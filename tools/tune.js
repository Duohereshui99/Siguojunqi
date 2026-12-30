/* 用 SPSA 自对弈调校估值参数：node tools/tune.js <np> <vis> <对局对数> <输出.json> [起点.json]
 * 每次同时对全部参数加减小扰动，各下一对换边局，按输赢方向微调 */
const { Worker, isMainThread, parentPort } = require('worker_threads');
const { playGame } = require('./arena.js');
const fs = require('fs'), J = JQ;
if (!isMainThread) {
  parentPort.on('message', m => {
    let s = 0;
    for (const k of [0, 1]) { const r = playGame({ np: m.np, vis: m.vis, cfgs: m.cfgs, seed: m.seed * 2 + k, scale: 1, maxPly: 1500 }); s += r.w === 0 ? 0.5 : r.w === 1 ? -0.5 : 0; }
    parentPort.postMessage({ s, d: m.d });
  });
} else {
  const [np, vis, N, out, from] = [+process.argv[2], process.argv[3], +process.argv[4], process.argv[5], process.argv[6]];
  const P0 = from ? JSON.parse(fs.readFileSync(from, 'utf8')) : J.paramsOf(np, vis !== 'open');
  const keys = [];
  for (const k in P0) if (Array.isArray(P0[k])) P0[k].forEach((v, i) => { if (v > 0) keys.push([k, i]); }); else if (P0[k] > 0) keys.push([k]);
  const get = (P, k) => k.length > 1 ? P[k[0]][k[1]] : P[k[0]];
  const th = keys.map(k => Math.log(get(P0, k)));
  const build = t => { const P = JSON.parse(JSON.stringify(P0)); keys.forEach((k, i) => { if (k.length > 1) P[k[0]][k[1]] = Math.exp(t[i]); else P[k[0]] = Math.exp(t[i]); }); return P; };
  const c = 0.16, a = 0.13 * c / (0.6 * Math.sqrt(N)), base = { ...J.LEVELS[3], samples: +(process.env.SAMPLES || 8), ms: 1000, deep: null, openDepth: 2 };
  const rng = J.makeRng(4242 + np);
  let sent = 0, done = 0, live = 0;
  const t0 = Date.now(), save = () => fs.writeFileSync(out, JSON.stringify(build(th), (k, v) => typeof v === 'number' ? +v.toPrecision(4) : v));
  for (let w = 0; w < +(process.env.THREADS || 4); w++) {
    const W = new Worker(__filename); live++;
    const feed = () => {
      if (sent >= N) { W.terminate(); if (--live === 0) { save(); console.log('完成', done, '对', ((Date.now() - t0) / 1000).toFixed(0) + 's'); console.log(fs.readFileSync(out, 'utf8')); } return; }
      sent++;
      const d = th.map(() => rng() < 0.5 ? -1 : 1);
      W.postMessage({ np, vis, d, seed: 700000 + sent, cfgs: [1, -1].map(s => ({ ...base, params: build(th.map((x, i) => x + s * c * d[i])) })) });
    };
    W.on('message', m => { done++; if (m.s) for (let i = 0; i < th.length; i++) th[i] += a * m.s * m.d[i] / c; if (done % 200 === 0) save(); feed(); });
    W.on('error', e => { console.error(e); process.exit(1); });
    feed();
  }
}
