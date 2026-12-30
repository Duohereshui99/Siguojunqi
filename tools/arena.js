/* 自对弈擂台：node tools/arena.js --np 4 --vis dark --a 3 --b 2 --games 100
 * 同一组布阵换边各下一局，减小运气成分。--a/--b 可为难度 1–4，或 JSON 覆盖项如 '{"base":4,"ms":200}' */
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const path = require('path');
for (const f of ['engine', 'infer', 'ai']) require(path.join(process.env.JQ_SRC || path.join(__dirname, '../src'), f + '.js'));
const J = JQ;

function parseCfg(x) {
  if (/^\d$/.test(x)) return J.LEVELS[+x];
  const o = JSON.parse(x);
  return { ...J.LEVELS[o.base || 4], ...o };
}
function playGame({ np, vis, cfgs, seed, scale, maxPly }) {
  const rng = J.makeRng(seed >> 1), swap = seed & 1;
  const layouts = Array.from({ length: np }, () => J.makeLayout(rng));
  const g = new J.Game({ np, vis, layouts, first: (seed >> 1) % np });
  const time = [0, 0], cnt = [0, 0], mx = [0, 0];
  let hits = 0;
  while (!g.over && g.ply < maxPly) {
    const side = g.team(g.turn) ^ swap;
    const r = J.think(g.observe(g.turn), cfgs[side], (seed * 7919 + g.ply * 104729) >>> 0, scale);
    time[side] += r.ms; cnt[side]++; mx[side] = Math.max(mx[side], r.ms);
    const e = g.play(r.from, r.to);
    if (e.res) hits++;
  }
  const w = g.over ? g.over.winner : -1;
  return { w: w < 0 ? -1 : w ^ swap, ply: g.ply, why: g.over ? g.over.why : 'max', time, cnt, mx, hits };
}
module.exports = { playGame, parseCfg };

if (!isMainThread && workerData && workerData.cfgs) {
  const cfgs = workerData.cfgs.map(parseCfg);
  parentPort.on('message', seed => parentPort.postMessage(playGame({ ...workerData, cfgs, seed })));
} else if (isMainThread && require.main === module) {
  const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
  const np = +arg('np', 4), vis = arg('vis', 'dark'), games = +arg('games', 40), scale = +arg('scale', 1), seed0 = +arg('seed', 1000);
  const cfgs = [arg('a', '3'), arg('b', '2')], threads = +arg('threads', 4), maxPly = +arg('maxply', 3000);
  const tot = { a: 0, b: 0, d: 0, ply: 0, why: {}, time: [0, 0], cnt: [0, 0], mx: [0, 0], hits: 0 };
  let next = 0, done = 0;
  const t0 = Date.now();
  for (let t = 0; t < threads; t++) {
    const w = new Worker(__filename, { workerData: { np, vis, cfgs, scale, maxPly } });
    const feed = () => { if (next < games) w.postMessage(seed0 * 2 + next++); else w.terminate(); };
    w.on('message', r => {
      done++;
      if (r.w === 0) tot.a++; else if (r.w === 1) tot.b++; else tot.d++;
      tot.ply += r.ply; tot.hits += r.hits; tot.why[r.why] = (tot.why[r.why] || 0) + 1;
      for (const k of [0, 1]) { tot.time[k] += r.time[k]; tot.cnt[k] += r.cnt[k]; tot.mx[k] = Math.max(tot.mx[k], r.mx[k]); }
      if (done === games) {
        const s = (tot.a + tot.d / 2) / games, se = Math.sqrt(s * (1 - s) / games);
        console.log(`[${np}人 ${vis}] A=${cfgs[0]} B=${cfgs[1]}  A胜${tot.a} 和${tot.d} B胜${tot.b}  得分率 ${(s * 100).toFixed(1)}% ±${(se * 100).toFixed(1)}  平均${(tot.ply / games).toFixed(0)}步 碰子${(tot.hits / games).toFixed(0)}  结局${JSON.stringify(tot.why)}  每步ms A${(tot.time[0] / tot.cnt[0]).toFixed(0)}/B${(tot.time[1] / tot.cnt[1]).toFixed(0)} 峰值 ${tot.mx.map(x => x.toFixed(0))}  用时${((Date.now() - t0) / 1000).toFixed(0)}s`);
      }
      feed();
    });
    w.on('error', e => { console.error(e); process.exit(1); });
    feed();
  }
}
