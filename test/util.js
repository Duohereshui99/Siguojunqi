require('../src/engine.js');
const { Game, getBoard, PER, COUNTS, slotAllows, layoutError } = JQ;

// 任意合法随机布阵
function randomLayout(rng = Math.random) {
  const out = new Array(PER).fill(-1);
  const pick = a => a[(rng() * a.length) | 0];
  for (const t of [JQ.FLAG, JQ.MINE, JQ.BOMB]) {
    for (let i = 0; i < COUNTS[t]; i++) {
      const free = [];
      for (let k = 0; k < PER; k++) if (out[k] < 0 && slotAllows(k, t)) free.push(k);
      out[pick(free)] = t;
    }
  }
  const rest = [];
  for (let t = 3; t < 12; t++) for (let i = 0; i < COUNTS[t]; i++) rest.push(t);
  for (let i = rest.length - 1; i > 0; i--) { const j = (rng() * (i + 1)) | 0;[rest[i], rest[j]] = [rest[j], rest[i]]; }
  for (let k = 0; k < PER; k++) if (out[k] < 0) out[k] = rest.pop();
  const e = layoutError(out);
  if (e) throw new Error(e);
  return out;
}

// 自定义残局：pieces = [[方, 兵种, 节点], ...]
function position(np, pieces, { turn = 0, vis = 'dark' } = {}) {
  const g = new Game({ np, vis, layouts: Array.from({ length: np }, () => randomLayout()), first: turn });
  g.pos.fill(-1); g.at.fill(-1); g.type.fill(JQ.PAI);
  const used = new Array(np).fill(0);
  const ids = [];
  for (const [p, t, n] of pieces) {
    const id = p * PER + used[p]++;
    g.type[id] = t; g.pos[id] = n; g.at[n] = id; ids.push(id);
  }
  for (let p = 0; p < np; p++) g.alive[p] = used[p] > 0;
  return { g, ids };
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
module.exports = { randomLayout, position, mulberry };
