const test = require('node:test');
const assert = require('node:assert');
const { randomLayout, position, mulberry } = require('./util.js');
const J = JQ;
const B4 = J.getBoard(4), B2 = J.getBoard(2);
const dests = (g, n) => new Set(g.movesFrom(n).keys());

test('棋盘：节点、行营、大本营数量', () => {
  assert.equal(B4.N, 129); assert.equal(B2.N, 60);
  for (const B of [B4, B2]) {
    assert.equal(B.camp.reduce((a, b) => a + b), 5 * B.np);
    assert.equal(B.hq.reduce((a, b) => a + b), 2 * B.np);
    for (const n of B.nodes) if (n.camp) { assert.equal(B.road[n.id].length, 8); assert.equal(B.onRail[n.id], 0); }
    const xy = new Set(B.nodes.map(n => n.x + ',' + n.y));
    assert.equal(xy.size, B.N);
  }
  assert.equal(J.COUNTS.reduce((a, b) => a + b), 25);
});

// 独立实现的参照：按「方向」逐格行走，而不是引擎所用的预计算直线
function referenceSlides(B, occ, from) {
  const out = new Set();
  const pos = new Map(B.nodes.map(n => [n.x + ',' + n.y, n.id]));
  const N = id => B.nodes[id];
  const railEdge = (a, b) => B.rail[a].includes(b);
  const walk = (cur, dx, dy) => {
    const next = [];
    // 同方向直行
    for (let k = 1; k <= 2; k++) {
      const id = pos.get((N(cur).x + dx * k) + ',' + (N(cur).y + dy * k));
      if (id !== undefined) { if (railEdge(cur, id)) next.push([id, dx, dy]); break; }
    }
    // 弯轨：只在四角，沿本方边线驶向中央时可转入邻方边线
    if (B.np === 4) {
      const { x, y } = N(cur);
      const arcs = [[6, 11, 0, -1, 5, 10, -1, 0], [10, 11, 0, -1, 11, 10, 1, 0], [6, 5, 0, 1, 5, 6, -1, 0], [10, 5, 0, 1, 11, 6, 1, 0]];
      for (const [ax, ay, adx, ady, bx, by, bdx, bdy] of arcs) {
        if (x === ax && y === ay && dx === adx && dy === ady) next.push([pos.get(bx + ',' + by), bdx, bdy]);
        if (x === bx && y === by && dx === -bdx && dy === -bdy) next.push([pos.get(ax + ',' + ay), -adx, -ady]);
      }
    }
    for (const [id, ddx, ddy] of next) {
      if (occ(id) === 'mine') continue;
      out.add(id);
      if (occ(id) === null) walk(id, ddx, ddy);
    }
  };
  if (B.onRail[from]) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) walk(from, dx, dy);
  // 从角点出发也能直接上弯轨
  if (B.np === 4) {
    const { x, y } = N(from);
    for (const [ax, ay, , , bx, by, bdx, bdy] of [[6, 11, 0, -1, 5, 10, -1, 0], [10, 11, 0, -1, 11, 10, 1, 0], [6, 5, 0, 1, 5, 6, -1, 0], [10, 5, 0, 1, 11, 6, 1, 0]]) {
      if (x === ax && y === ay) { const id = pos.get(bx + ',' + by); if (occ(id) !== 'mine') { out.add(id); if (occ(id) === null) walk(id, bdx, bdy); } }
      if (x === bx && y === by) { const id = pos.get(ax + ',' + ay); const dy2 = ay > 8 ? 1 : -1; if (occ(id) !== 'mine') { out.add(id); if (occ(id) === null) walk(id, 0, dy2); } }
    }
  }
  return out;
}

test('走法：与独立参照实现逐一比对（随机局面）', () => {
  const rng = mulberry(7);
  for (const np of [4, 2]) {
    const B = J.getBoard(np);
    for (let round = 0; round < 400; round++) {
      const g = new J.Game({ np, layouts: Array.from({ length: np }, () => randomLayout(rng)) });
      const keep = 0.15 + rng() * 0.7;
      const nodes = [...Array(B.N).keys()].sort(() => rng() - 0.5);
      g.at.fill(-1);
      let k = 0;
      for (let id = 0; id < g.n; id++) {
        if (rng() < keep) { g.pos[id] = nodes[k++]; g.at[g.pos[id]] = id; if (k >= B.N) break; } else g.pos[id] = -1;
      }
      for (let id = 0; id < g.n; id++) if (g.pos[id] >= 0 && g.at[g.pos[id]] !== id) g.pos[id] = -1;
      for (let id = 0; id < g.n; id++) {
        const from = g.pos[id];
        if (from < 0) continue;
        const me = g.team(g.owner(id));
        const occ = n => g.at[n] < 0 ? null : g.team(g.owner(g.at[n])) === me ? 'mine' : 'foe';
        const got = dests(g, from);
        let want = new Set();
        if (g.type[id] > 1 && !B.hq[from]) {
          for (const n of B.nodes) { // 公路一步：几何相邻，斜向须有行营
            const f = B.nodes[from];
            const dx = Math.abs(n.x - f.x), dy = Math.abs(n.y - f.y);
            const same = n.p === f.p && n.p >= 0;
            const adj = same && (dx + dy === 1 || (dx === 1 && dy === 1 && (n.camp || f.camp)));
            const front = np === 2 && n.p !== f.p && n.r === 0 && f.r === 0 && dx === 0 && n.c % 2 === 0;
            if ((adj || front) && (occ(n.id) === null || (occ(n.id) === 'foe' && !n.camp))) want.add(n.id);
          }
          for (const n of referenceSlides(B, occ, from)) want.add(n);
          if (g.type[id] === J.ENG && B.onRail[from]) {
            const seen = new Set([from]), q = [from];
            while (q.length) for (const v of B.rail[q.pop()]) {
              if (seen.has(v)) continue;
              if (occ(v) === null) { seen.add(v); q.push(v); want.add(v); } else if (occ(v) === 'foe') want.add(v);
            }
          }
        }
        assert.deepEqual([...got].sort((a, b) => a - b), [...want].sort((a, b) => a - b), `np=${np} from=${from} type=${g.type[id]}`);
        for (const [to, path] of g.movesFrom(from)) { // 路径必须首尾正确、逐段相连、途中无子
          assert.equal(path[0], from); assert.equal(path[path.length - 1], to);
          for (let i = 1; i < path.length; i++) {
            assert.ok(B.road[path[i - 1]].includes(path[i]) || B.rail[path[i - 1]].includes(path[i]));
            if (i < path.length - 1) assert.equal(g.at[path[i]], -1);
          }
        }
      }
    }
  }
});

test('铁路：普通棋子直行与过弯轨，不能拐直角；工兵可以', () => {
  const at = B4.at;
  const { g } = position(4, [[0, J.LV, at(0, 4, 0)], [0, J.FLAG, at(0, 5, 1)], [1, J.PAI, at(1, 5, 0)], [2, J.PAI, at(2, 5, 0)], [3, J.PAI, at(3, 5, 0)]]);
  const d = dests(g, at(0, 4, 0));
  assert.ok(d.has(at(2, 4, 4)), '穿过九宫直达对家');
  assert.ok(d.has(at(3, 4, 4)), '经弯轨到左家');
  assert.ok(d.has(at(0, 4, 4)), '第五行横向');
  assert.ok(!d.has(at(0, 0, 1)), '不能拐到前线横轨');
  assert.ok(!d.has(B4.mid(2, 1)), '不能在九宫拐弯');
  g.type[0] = J.ENG;
  const e = dests(g, at(0, 4, 0));
  assert.ok(e.has(at(0, 0, 1)) && e.has(B4.mid(2, 1)) && e.has(at(1, 4, 2)));
  assert.ok(g.engineerOnly(at(0, 4, 0), at(0, 0, 1)));
  assert.ok(!g.engineerOnly(at(0, 4, 0), at(2, 4, 4)));
});

test('双人棋盘：前线只有左中右三条通路', () => {
  const at = B2.at;
  for (let c = 0; c < 5; c++) {
    const { g } = position(2, [[0, J.LV, at(0, 0, c)], [1, J.PAI, at(1, 5, 0)]]);
    assert.equal(dests(g, at(0, 0, c)).has(at(1, 0, 4 - c)), c % 2 === 0);
  }
});

test('行营不可攻击，大本营棋子不能动，地雷军旗不能动', () => {
  const at = B4.at;
  const { g } = position(4, [
    [0, J.SI, at(0, 1, 0)], [1, J.PAI, at(0, 1, 1)], [1, J.PAI, at(0, 2, 0)],
    [0, J.JUN, at(0, 5, 1)], [0, J.MINE, at(0, 4, 2)], [0, J.FLAG, at(0, 5, 3)],
    [2, J.PAI, at(2, 5, 0)], [3, J.PAI, at(3, 5, 0)]]);
  const d = dests(g, at(0, 1, 0));
  assert.ok(!d.has(at(0, 1, 1))); assert.ok(d.has(at(0, 2, 0)));
  for (const [r, c] of [[5, 1], [4, 2], [5, 3]]) assert.equal(dests(g, at(0, r, c)).size, 0);
});

test('不能吃盟友，也不能落在盟友格', () => {
  const at = B4.at;
  const { g } = position(4, [[0, J.SI, at(0, 1, 0)], [2, J.PAI, at(0, 0, 0)], [1, J.PAI, at(1, 5, 0)], [3, J.PAI, at(3, 5, 0)]]);
  assert.ok(!dests(g, at(0, 1, 0)).has(at(0, 0, 0)));
});

test('碰子规则表', () => {
  const { battle, WIN, LOSE, BOTH } = J;
  for (let a = 2; a < 12; a++) for (let d = 0; d < 12; d++) {
    const r = battle(a, d);
    if (d === J.FLAG) assert.equal(r, a === J.BOMB ? BOTH : WIN);
    else if (a === J.BOMB || d === J.BOMB) assert.equal(r, BOTH);
    else if (d === J.MINE) assert.equal(r, a === J.ENG ? WIN : LOSE);
    else assert.equal(r, a > d ? WIN : a === d ? BOTH : LOSE);
  }
});

test('地雷炸死攻方后仍留在原处；工兵挖雷进占', () => {
  const at = B2.at;
  let { g } = position(2, [[0, J.SI, at(1, 3, 0)], [0, J.FLAG, at(0, 5, 1)], [0, J.PAI, at(0, 3, 0)], [1, J.MINE, at(1, 4, 0)], [1, J.PAI, at(1, 5, 4)], [1, J.FLAG, at(1, 5, 1)]]);
  let ev = g.play(at(1, 3, 0), at(1, 4, 0));
  assert.equal(ev.res, J.LOSE); assert.equal(g.type[g.at[at(1, 4, 0)]], J.MINE);
  assert.deepEqual(ev.si, [0]);
  assert.equal(g.observe(1).types[1], J.FLAG, '司令阵亡后军旗对所有人可见');
  ({ g } = position(2, [[0, J.ENG, at(1, 3, 0)], [0, J.FLAG, at(0, 5, 1)], [1, J.MINE, at(1, 4, 0)], [1, J.PAI, at(1, 5, 4)], [1, J.FLAG, at(1, 5, 1)]]));
  ev = g.play(at(1, 3, 0), at(1, 4, 0));
  assert.equal(ev.res, J.WIN); assert.equal(g.at[at(1, 4, 0)], 0);
});

test('司令同归于尽时双方亮旗', () => {
  const at = B2.at;
  const { g } = position(2, [[0, J.SI, at(0, 0, 0)], [0, J.FLAG, at(0, 5, 1)], [0, J.PAI, at(0, 3, 0)], [1, J.SI, at(1, 0, 4)], [1, J.FLAG, at(1, 5, 3)], [1, J.PAI, at(1, 4, 0)]]);
  const ev = g.play(at(0, 0, 0), at(1, 0, 4));
  assert.equal(ev.res, J.BOTH); assert.deepEqual([...ev.si].sort(), [0, 1]);
  assert.equal(g.observe(0).types[J.PER + 1], J.FLAG); assert.equal(g.observe(1).types[1], J.FLAG);
});

test('四人局：扛旗后该方全部棋子移除，轮次跳过；两家出局则结束', () => {
  const at = B4.at;
  const { g } = position(4, [
    [0, J.PAI, at(1, 4, 1)], [0, J.LIAN, at(3, 4, 1)], [0, J.FLAG, at(0, 5, 1)],
    [1, J.FLAG, at(1, 5, 1)], [1, J.SI, at(1, 3, 0)],
    [2, J.PAI, at(2, 3, 0)], [2, J.FLAG, at(2, 5, 1)],
    [3, J.FLAG, at(3, 5, 1)], [3, J.SI, at(3, 3, 0)]]);
  let ev = g.play(at(1, 4, 1), at(1, 5, 1));
  assert.equal(ev.flag, 1); assert.deepEqual(ev.out, [{ p: 1, why: 'flag' }]);
  assert.equal(g.alive[1], false); assert.equal(g.at[at(1, 3, 0)], -1); assert.equal(g.turn, 2); assert.equal(g.over, null);
  g.play(at(2, 3, 0), at(2, 2, 0));
  assert.equal(g.turn, 3);
  g.play(at(3, 3, 0), at(3, 2, 0));
  assert.equal(g.turn, 0);
  ev = g.play(at(3, 4, 1), at(3, 5, 1));
  assert.deepEqual(g.over, { winner: 0, why: 'flag' });
});

test('无子可动判负', () => {
  const at = B2.at;
  const { g } = position(2, [[0, J.LV, at(0, 0, 0)], [0, J.FLAG, at(0, 5, 1)], [1, J.PAI, at(1, 0, 4)], [1, J.FLAG, at(1, 5, 1)], [1, J.MINE, at(1, 4, 1)]]);
  const ev = g.play(at(0, 0, 0), at(1, 0, 4));
  assert.deepEqual(ev.out, [{ p: 1, why: 'stuck' }]); assert.deepEqual(g.over, { winner: 0, why: 'stuck' });
});

test('连续 31 回合无碰子判和', () => {
  const at = B2.at;
  const { g } = position(2, [[0, J.LV, at(0, 3, 0)], [0, J.FLAG, at(0, 5, 1)], [1, J.LV, at(1, 3, 0)], [1, J.FLAG, at(1, 5, 1)]]);
  let n = 0;
  while (!g.over) {
    const p = g.turn, a = at(p, 3, 0), b = at(p, 2, 0);
    g.play(g.at[a] >= 0 ? a : b, g.at[a] >= 0 ? b : a); n++;
  }
  assert.equal(n, 62); assert.deepEqual(g.over, { winner: -1, why: 'quiet' });
});

test('可见性：暗棋/双明/全明只露出该露的', () => {
  const rng = mulberry(3);
  const layouts = [0, 1, 2, 3].map(() => randomLayout(rng));
  const seen = (vis, me) => { const o = new J.Game({ np: 4, vis, layouts }).observe(me).types; return [0, 1, 2, 3].map(p => o.slice(p * 25, p * 25 + 25).every(t => t >= 0) ? 1 : o.slice(p * 25, p * 25 + 25).every(t => t < 0) ? 0 : -1); };
  assert.deepEqual(seen('dark', 0), [1, 0, 0, 0]);
  assert.deepEqual(seen('dark', 3), [0, 0, 0, 1]);
  assert.deepEqual(seen('ally', 0), [1, 0, 1, 0]);
  assert.deepEqual(seen('ally', 1), [0, 1, 0, 1]);
  assert.deepEqual(seen('open', 2), [1, 1, 1, 1]);
});

test('布阵约束', () => {
  const rng = mulberry(11);
  const ok = randomLayout(rng);
  assert.equal(J.layoutError(ok), null);
  const swap = (i, j) => { const a = ok.slice();[a[i], a[j]] = [a[j], a[i]]; return a; };
  const front = J.SLOTS.findIndex(([r]) => r === 0);
  assert.match(J.layoutError(swap(front, ok.indexOf(J.BOMB))), /炸弹/);
  assert.match(J.layoutError(swap(front, ok.indexOf(J.MINE))), /地雷/);
  assert.match(J.layoutError(swap(front, ok.indexOf(J.FLAG))), /军旗/);
});

test('随机对局跑到终局：不变量成立，快照可还原', () => {
  const rng = mulberry(99);
  for (let game = 0; game < 60; game++) {
    const np = game % 2 ? 4 : 2;
    const g = new J.Game({ np, vis: 'dark', layouts: Array.from({ length: np }, () => randomLayout(rng)), first: game % np });
    let guard = 0;
    while (!g.over && guard++ < 6000) {
      const ms = g.allMoves(g.turn);
      assert.ok(ms.length > 0);
      const [a, b] = ms[(rng() * ms.length) | 0];
      const snap = guard % 37 === 0 ? JSON.stringify(g.snapshot()) : null;
      g.play(a, b);
      if (snap && !g.over) {
        const after = g.snapshot(), log = g.log.slice();
        g.restore(JSON.parse(snap));
        assert.equal(JSON.stringify(g.snapshot()), snap);
        g.play(a, b);
        assert.equal(JSON.stringify(g.snapshot()), JSON.stringify(after));
        assert.equal(g.log.length, log.length);
      }
      for (let i = 0; i < g.n; i++) if (g.pos[i] >= 0) assert.equal(g.at[g.pos[i]], i);
      let c = 0; for (let n = 0; n < g.B.N; n++) if (g.at[n] >= 0) c++;
      assert.equal(c, [...g.pos].filter(x => x >= 0).length);
    }
    assert.ok(g.over, '对局应能结束');
  }
});
