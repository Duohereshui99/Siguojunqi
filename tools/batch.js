/* 并行跑一批对比实验：node tools/batch.js jobs.json [每组局数]，4 线程共享任务队列，结束后按组汇总 */
const { Worker, isMainThread, parentPort } = require('worker_threads');
const { playGame, parseCfg } = require('./arena.js');
if (!isMainThread) {
  parentPort.on('message', j => { const r = playGame({ ...j, cfgs: j.cfgs.map(parseCfg) }); parentPort.postMessage({ job: j.job, r }); });
} else {
  const fs = require('fs');
  const jobs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), games = +(process.argv[3] || 100);
  const q = [];
  jobs.forEach((j, k) => { for (let i = 0; i < (j.games || games); i++) q.push({ job: k, np: j.np, vis: j.vis, cfgs: [j.a, j.b].map(x => typeof x === 'number' ? '' + x : JSON.stringify(x)), seed: (j.seed || 5000) * 2 + i, scale: j.scale || 1, maxPly: 2500 }); });
  // 交错执行，保证每组进度均衡
  q.sort((a, b) => (a.seed % 100000) - (b.seed % 100000) || a.job - b.job);
  const tot = jobs.map(() => ({ a: 0, b: 0, d: 0, n: 0, ply: 0, t: [0, 0], c: [0, 0] }));
  let next = 0, live = 0;
  const t0 = Date.now(), limit = +(process.env.LIMIT || 1e9) * 1000;
  const report = () => {
    jobs.forEach((j, k) => {
      const x = tot[k], s = (x.a + x.d / 2) / x.n, se = Math.sqrt(Math.max(.01, s * (1 - s)) / x.n);
      console.log(`${(j.name || k + '').padEnd(26)} ${j.np}人${j.vis.padEnd(5)} A${x.a}/和${x.d}/B${x.b}  ${(s * 100).toFixed(1)}% ±${(se * 100).toFixed(1)}  ${(x.ply / x.n).toFixed(0)}步  ms ${(x.t[0] / x.c[0]).toFixed(1)}/${(x.t[1] / x.c[1]).toFixed(1)}`);
    });
    console.log(`共 ${tot.reduce((a, b) => a + b.n, 0)} 局，${((Date.now() - t0) / 1000).toFixed(0)}s`);
  };
  for (let t = 0; t < +(process.env.THREADS || 4); t++) {
    const w = new Worker(__filename); live++;
    const feed = () => { if (next < q.length && Date.now() - t0 < limit) w.postMessage(q[next++]); else { w.terminate(); if (--live === 0) report(); } };
    w.on('message', ({ job, r }) => {
      const x = tot[job]; x.n++; x.ply += r.ply;
      if (r.w === 0) x.a++; else if (r.w === 1) x.b++; else x.d++;
      for (const k of [0, 1]) { x.t[k] += r.time[k]; x.c[k] += r.cnt[k]; }
      feed();
    });
    w.on('error', e => { console.error(e); process.exit(1); });
    feed();
  }
}
