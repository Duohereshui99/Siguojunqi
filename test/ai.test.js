const test = require('node:test');
const assert = require('node:assert');
require('./util.js');
require('../src/infer.js'); require('../src/ai.js');
const J = JQ, { PER, COUNTS, RES } = J;
const count = types => { const c = new Array(12).fill(0); for (const t of types) c[t]++; return c; };
const newGame = (np, vis, rng, wild) => new J.Game({ np, vis, layouts: Array.from({ length: np }, () => wild ? J.randomLayout(rng) : J.makeLayout(rng)) });
// 随机走一步，偏好碰子，让局面尽快产生情报
function wander(g, rng, hot = 0.3) {
  let ms = g.allMoves(g.turn);
  const caps = ms.filter(m => g.at[m[1]] >= 0);
  if (caps.length && rng() < hot) ms = caps;
  const m = ms[(rng() * ms.length) | 0];
  return g.play(m[0], m[1]);
}

test('布阵库：全部合规，镜像与随机变化后仍合规', () => {
  const rng = J.makeRng(1);
  for (const f of J.FORMATIONS) { assert.equal(J.layoutError(f.types), null, f.name); assert.equal(J.layoutError(J.mirrorLayout(f.types)), null, f.name); }
  for (let i = 0; i < 400; i++) { assert.equal(J.layoutError(J.makeLayout(rng)), null); assert.equal(J.layoutError(J.randomLayout(rng)), null); }
});

test('推断与抽样：真实兵种从不被排除，抽样满足所有公开战报', () => {
  const rng = J.makeRng(5);
  let calls = 0, samples = 0;
  for (let k = 0; k < 16; k++) {
    const np = k % 2 ? 4 : 2, g = newGame(np, np === 4 && k % 4 === 1 ? 'ally' : 'dark', rng, k % 3 === 0);
    for (let s = 1; !g.over && s < 2500; s++) {
      wander(g, rng);
      if (s % 40 || g.over) continue;
      for (let p = 0; p < np; p++) {
        if (!g.alive[p]) continue;
        const o = g.observe(p), know = J.deduce(o); calls++;
        for (let i = 0; i < g.n; i++) assert.ok(know.mask[i] >> g.type[i] & 1, '真实兵种被推断排除');
        const S = new J.Sampler(o, know, rng);
        for (let q = 0; q < 3; q++) {
          const T = S.next(); samples++;
          for (let i = 0; i < g.n; i++) assert.ok(know.mask[i] >> T[i] & 1, '抽样超出推断范围');
          for (const e of know.rel) assert.equal(RES[T[e.a] * 12 + T[e.d]], e.res, '抽样与战报矛盾');
          for (let x = 0; x < np; x++) assert.deepEqual(count(T.slice(x * PER, x * PER + PER)), COUNTS);
        }
      }
    }
  }
  assert.ok(calls > 150 && samples > 450, `样本太少 ${calls}/${samples}`);
});

test('搜索核心与规则引擎一致：走法、走子结果、增量估值、悔步', () => {
  const rng = J.makeRng(9);
  let checks = 0;
  for (let k = 0; k < 12; k++) {
    const np = k % 2 ? 4 : 2, g = newGame(np, 'open', rng), C = J.core(np);
    for (let s = 0; !g.over && s < 900; s++) {
      if (s % 13 === 0) {
        const o = g.observe(g.turn);
        C.setBelief(false); C.setPosition(o); C.setTypes(o.types); C.buildDist(o.types.map(t => t < 2 ? 1 : 0));
        C.buildValues(); C.trueGain(); C.buildEval(); C.resetEval();
        const n = C.gen(g.turn, 2, C.L[0], C.S[0]), list = [...C.L[0].slice(0, n)];
        assert.deepEqual(list.map(m => C.pos[m >> 8] * 1000 + (m & 255)).sort((a, b) => a - b), g.allMoves(g.turn).map(m => m[0] * 1000 + m[1]).sort((a, b) => a - b));
        const state = () => JSON.stringify([[...C.at], [...C.pos], C.turn, C.ev, [...C.alive]]), before = state();
        for (const m of list) {
          const G = Object.assign(Object.create(J.Game.prototype), g, { type: g.type.slice(), pos: g.pos.slice(), at: g.at.slice(), shown: g.shown.slice(), alive: g.alive.slice(), log: [] });
          const e = G.play(C.pos[m >> 8], m & 255);
          C.make(m >> 8, m & 255); checks++;
          if (!e.out.some(x => x.why === 'stuck')) assert.deepEqual([...C.at], [...G.at]);
          let v = 0;
          for (let i = 0; i < C.NP; i++) if (C.pos[i] >= 0) v += (C.tm[i] ? -1 : 1) * C.pst[C.base[i] + C.pos[i]];
          assert.ok(Math.abs(v - C.ev) < 0.01, `增量估值偏差 ${v} ${C.ev}`);
          C.unmake();
          assert.equal(state(), before);
        }
      }
      wander(g, rng, 0.35);
    }
  }
  assert.ok(checks > 3000, '检查次数太少 ' + checks);
});

test('AI 不偷看：公开信息相同、暗子不同的两局，AI 看到的与走出的完全一样', () => {
  const rng = J.makeRng(21);
  for (const [np, vis] of [[2, 'dark'], [4, 'dark'], [4, 'ally']]) for (let k = 0; k < 3; k++) {
    const mine = J.makeLayout(rng), mate = J.makeLayout(rng);
    const mk = () => new J.Game({ np, vis, first: 0, layouts: Array.from({ length: np }, (_, p) => p === 0 ? mine : vis === 'ally' && p === 2 ? mate : J.randomLayout(rng)) });
    const a = mk(), b = mk();
    assert.notDeepEqual([...a.type], [...b.type]);
    assert.deepEqual(a.observe(0), b.observe(0));
    for (const lv of [1, 2, 3, 4]) {
      const cfg = { ...J.LEVELS[lv], ms: 1e9, samples: 4 };
      if (cfg.deep) cfg.deep = { ...cfg.deep, k: 4, depth: 2, samples: 2 };
      const [x, y] = [a, b].map(g => J.think(g.observe(0), cfg, 77));
      assert.deepEqual([x.from, x.to, x.score], [y.from, y.to, y.score]);
    }
  }
});

test('可见范围：暗棋看不到盟友，双明看得到盟友但看不到敌方，全明全看得到', () => {
  const rng = J.makeRng(3), seen = (g, p) => { const o = g.observe(p); return Array.from({ length: g.np }, (_, q) => o.types.slice(q * PER, q * PER + PER).filter(t => t >= 0).length); };
  assert.deepEqual(seen(newGame(4, 'dark', rng), 1), [0, 25, 0, 0]);
  assert.deepEqual(seen(newGame(4, 'ally', rng), 1), [0, 25, 0, 25]);
  assert.deepEqual(seen(newGame(4, 'open', rng), 1), [25, 25, 25, 25]);
  assert.deepEqual(seen(newGame(2, 'dark', rng), 0), [25, 0]);
  assert.deepEqual(seen(newGame(2, 'open', rng), 0), [25, 25]);
});

test('估值参数：每种模式都齐全且是有限数', () => {
  const keys = Object.keys(J.BASE);
  for (const np of [2, 4]) for (const dark of [true, false]) {
    const P = J.paramsOf(np, dark);
    for (const k of keys) for (const v of [P[k]].flat()) assert.ok(Number.isFinite(v), `${np}人 ${dark ? '暗' : '明'} 缺参数 ${k}`);
  }
});

test('AI 会吃子：每种模式、每档难度自己对下 40 回合内都有碰子', () => {
  const rng = J.makeRng(61);
  for (const [np, vis] of [[2, 'dark'], [2, 'open'], [4, 'dark'], [4, 'ally'], [4, 'open']]) for (const lv of [1, 2, 3, 4]) {
    const g = newGame(np, vis, rng); let hits = 0;
    for (let s = 0; !g.over && s < 40 * np && hits < 3; s++) { const r = J.think(g.observe(g.turn), lv, s, 0.02); if (g.play(r.from, r.to).res) hits++; }
    assert.ok(hits >= 3, `${np}人${vis} ${J.LEVELS[lv].name} 只碰了 ${hits} 次子`);
  }
});

test('AI 在各模式、各难度下从头到尾只走合法步', () => {
  const rng = J.makeRng(33);
  for (const [np, vis] of [[2, 'dark'], [2, 'open'], [4, 'dark'], [4, 'ally'], [4, 'open']]) {
    const g = newGame(np, vis, rng), lv = Array.from({ length: np }, (_, p) => 1 + (p + np) % 4);
    for (let s = 0; !g.over && s < 260; s++) {
      const o = g.observe(g.turn), r = J.think(o, lv[g.turn], s, 0.02);
      assert.ok(Number.isFinite(r.score), '评分不是有限值');
      g.play(r.from, r.to); // 不合法会抛错
    }
  }
});

test('明棋残局：能一步扛旗就扛旗', () => {
  const { position } = require('./util.js'), B = J.getBoard(2);
  const { g } = position(2, [[0, J.LIAN, B.at(1, 4, 1)], [0, J.FLAG, B.at(0, 5, 1)], [0, J.SI, B.at(0, 0, 0)],
    [1, J.FLAG, B.at(1, 5, 1)], [1, J.JUN, B.at(1, 2, 0)], [1, J.PAI, B.at(1, 0, 2)]], { vis: 'open' });
  for (const lv of [2, 3, 4]) { const r = J.think(g.observe(0), lv, 5, 0.2); assert.equal(r.to, B.at(1, 5, 1), J.LEVELS[lv].name); }
});

test('临近判和：占优的一方宁可拼子也不拖成和棋，平时则不做亏本交换', () => {
  const { position } = require('./util.js'), B = J.getBoard(2);
  const set = () => position(2, [[0, J.SI, B.at(0, 3, 2)], [0, J.FLAG, B.at(0, 5, 1)], [0, J.JUN, B.at(0, 0, 2)],
    [1, J.FLAG, B.at(1, 5, 1)], [1, J.BOMB, B.at(1, 0, 2)], [1, J.PAI, B.at(1, 3, 0)]], { vis: 'open' }).g;
  for (const lv of [2, 3, 4]) {
    const a = set(), b = set(); b.quiet = b.drawLimit() - 1;
    if (lv < 4) assert.ok(a.at[J.think(a.observe(0), lv, 7, 0.2).to] < 0, J.LEVELS[lv].name + ' 平时不该拿军长换炸弹'); // 大师能算到换完必胜，另当别论
    assert.ok(b.at[J.think(b.observe(0), lv, 7, 0.2).to] >= 0, J.LEVELS[lv].name + ' 眼看判和却不碰子');
  }
});
