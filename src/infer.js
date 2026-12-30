/* 四国军棋 · 布阵库、逻辑推断与局面抽样
 *   deduce   由公开战报推断每个暗子可能是哪些兵种（AI 与界面的「推断标记」共用）
 *   Sampler  在推断允许的范围内，按常见布阵习惯抽样出若干套「可能的真实局面」
 */
(function (root) {
  'use strict';
  const J = root.JQ;
  const { FLAG, MINE, BOMB, ENG, PAI, LIAN, YING, TUAN, LV, SHI, JUN, SI,
    CHARS, COUNTS, PER, WIN, LOSE, BOTH, SLOTS, battle, getBoard, slotAllows, layoutError } = J;

  function makeRng(seed) {
    let a = (seed >>> 0) || 1;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const RES = new Uint8Array(144);
  for (let a = 0; a < 12; a++) for (let d = 0; d < 12; d++) RES[a * 12 + d] = battle(a, d);
  const ALL = 0xFFF, bit = t => 1 << t;
  const POP = new Uint8Array(4096);
  for (let i = 1; i < 4096; i++) POP[i] = POP[i >> 1] + (i & 1);
  const lowType = m => 31 - Math.clz32(m & -m);

  // ================================================================ 布阵
  // 每行依次为：前线 5、二排 3、三排 4、四排 3、五排 5、底线 5
  const FORMATIONS = [
    { name: '三角雷', rows: '团排师连旅 炸营炸 军工连司 旅团师 工雷营连工 雷旗雷排排' },
    { name: '虚实雷', rows: '旅连团排师 司炸军 炸排营旅 团师营 工连雷雷工 连排雷旗工' },
    { name: '双炸护帅', rows: '师连营连旅 旅炸团 炸司排军 工师团 工雷连营工 雷旗雷排排' },
    { name: '快攻', rows: '军排旅排师 炸师炸 旅连连司 团营团 工连工雷工 营排雷旗雷' },
    { name: '稳守反击', rows: '营团连旅团 师炸师 司工工军 炸旅营 连雷排连工 雷旗雷排排' },
    { name: '假旗诱敌', rows: '旅排营团师 炸连旅 军工营炸 师团司 工雷连工连 雷排雷旗排' },
    { name: '重兵左翼', rows: '师营团连排 军炸旅 司旅连工 师炸团 营工雷雷连 排排雷旗工' },
    { name: '藏锋', rows: '团连师排旅 旅炸军 炸营团连 师工司 工雷工营连 雷旗雷排排' },
    { name: '中路突破', rows: '连旅师团营 团司炸 炸师旅连 军工工 连工雷雷营 排排雷旗排' },
    { name: '两翼齐飞', rows: '师排连营师 炸团炸 旅营连旅 司团军 工雷工连工 雷旗雷排排' },
  ];
  const parseLayout = rows => [...rows.replace(/\s/g, '')].map(ch => CHARS.indexOf(ch));
  for (const f of FORMATIONS) {
    f.types = parseLayout(f.rows);
    const e = layoutError(f.types);
    if (e) throw new Error(f.name + '：' + e);
  }
  const MIRROR = SLOTS.map(([r, c]) => SLOTS.findIndex(([a, b]) => a === r && b === 4 - c));
  const mirror = types => MIRROR.map(k => types[k]);

  function shuffleLayout(types, rng, swaps) {
    const out = types.slice();
    for (let s = 0, guard = 0; s < swaps && guard < 400; guard++) {
      const i = (rng() * PER) | 0, j = (rng() * PER) | 0;
      if (out[i] === out[j] || !slotAllows(i, out[j]) || !slotAllows(j, out[i])) continue;
      if (out[i] < 2 || out[j] < 2) continue; // 旗与雷的骨架保持不动
      if (Math.abs(out[i] - out[j]) > 3 && rng() < 0.7) continue;
      if ((SLOTS[i][0] === 5 && (SLOTS[i][1] === 1 || SLOTS[i][1] === 3)) && out[j] > PAI) continue; // 空大本营不放好子
      if ((SLOTS[j][0] === 5 && (SLOTS[j][1] === 1 || SLOTS[j][1] === 3)) && out[i] > PAI) continue;
      [out[i], out[j]] = [out[j], out[i]];
      s++;
    }
    return out;
  }
  // best：只从自对弈胜率靠前的阵型里挑（高难度 AI 用）
  const STRONG = ['快攻', '藏锋', '两翼齐飞', '双炸护帅', '三角雷'];
  function makeLayout(rng, best = false) {
    const lib = best ? FORMATIONS.filter(f => STRONG.includes(f.name)) : FORMATIONS;
    let t = lib[(rng() * lib.length) | 0].types;
    if (rng() < 0.5) t = mirror(t);
    return shuffleLayout(t, rng, 2 + ((rng() * 5) | 0));
  }
  function randomLayout(rng) { // 完全随机但合规
    const out = new Array(PER).fill(-1);
    for (const t of [FLAG, MINE, BOMB]) for (let i = 0; i < COUNTS[t]; i++) {
      const free = [];
      for (let k = 0; k < PER; k++) if (out[k] < 0 && slotAllows(k, t)) free.push(k);
      out[free[(rng() * free.length) | 0]] = t;
    }
    const rest = [];
    for (let t = ENG; t <= SI; t++) for (let i = 0; i < COUNTS[t]; i++) rest.push(t);
    for (let i = rest.length - 1; i > 0; i--) { const j = (rng() * (i + 1)) | 0;[rest[i], rest[j]] = [rest[j], rest[i]]; }
    return out.map(t => t < 0 ? rest.pop() : t);
  }

  // 先验：各布阵位出现各兵种的对数概率（阵型库 + 均匀分布混合，避免对怪异布阵毫无准备）
  const PRIOR = (() => {
    const rng = makeRng(20240601), cnt = SLOTS.map(() => new Float64Array(12)), M = 3000;
    for (let i = 0; i < M; i++) makeLayout(rng).forEach((t, k) => cnt[k][t]++);
    const uni = SLOTS.map(() => new Float64Array(12));
    for (let i = 0; i < M; i++) randomLayout(rng).forEach((t, k) => uni[k][t]++);
    return SLOTS.map((_, k) => Float64Array.from({ length: 12 }, (_, t) =>
      slotAllows(k, t) ? Math.log(0.55 * cnt[k][t] / M + 0.45 * uni[k][t] / M + 0.002) : -30));
  })();
  // 布阵位之间是否相邻（用于「雷多半挨着旗」）
  const SLOT_ADJ = SLOTS.map(([r, c]) => SLOTS.map(([a, b]) => Math.abs(a - r) + Math.abs(b - c) === 1));
  const HQ_SLOT = SLOTS.map(([r, c]) => r === 5 && (c === 1 || c === 3));

  // ================================================================ 推断
  const SLOT_MASK = SLOTS.map((_, k) => { let m = 0; for (let t = 0; t < 12; t++) if (slotAllows(k, t)) m |= bit(t); return m; });
  const CAP = new Uint8Array(4096); // 兵种集合的总枚数
  for (let m = 1; m < 4096; m++) CAP[m] = CAP[m & (m - 1)] + COUNTS[lowType(m)];

  // 返回 { mask[id]: 可能兵种位集, moved[id], rel: 双方都未知的碰子约束 }
  function deduce(obs, { smart = true } = {}) {
    const n = obs.np * PER, mask = new Uint16Array(n), moved = new Uint8Array(n), kills = new Uint8Array(n), attacks = new Uint8Array(n);
    const rel = [];
    for (let i = 0; i < n; i++) mask[i] = obs.types[i] >= 0 ? bit(obs.types[i]) : SLOT_MASK[i % PER];
    for (const e of obs.log) {
      moved[e.a] = 1;
      mask[e.a] &= ~(bit(FLAG) | bit(MINE));
      if (e.eng) mask[e.a] &= bit(ENG);
      if (e.d < 0) continue;
      attacks[e.a]++;
      if (e.res === WIN) kills[e.a]++;
      if (e.res === LOSE) kills[e.d]++;
      if (!smart) continue;
      if (e.flag >= 0) mask[e.d] &= bit(FLAG); else mask[e.d] &= ~bit(FLAG);
      rel.push(e);
      const dead = e.res === BOTH ? [e.a, e.d] : e.res === WIN ? [e.d] : [e.a];
      for (const x of dead) mask[x] &= e.si.includes((x / PER) | 0) ? bit(SI) : ~bit(SI); // 没亮旗 → 死的不是司令
    }
    if (smart) {
      const cnt = new Uint8Array(4096);
      for (let again = true, guard = 0; again && guard < 40; guard++) {
        again = false;
        const set = (i, m) => { if (m && m !== mask[i]) { mask[i] = m; again = true; } };
        for (const e of rel) { // 碰子结果的两两约束
          let ma = 0, md = 0;
          for (let a = 2; a < 12; a++) if (mask[e.a] & bit(a)) for (let d = 0; d < 12; d++)
            if ((mask[e.d] & bit(d)) && RES[a * 12 + d] === e.res) { ma |= bit(a); md |= bit(d); }
          set(e.a, mask[e.a] & ma); set(e.d, mask[e.d] & md);
        }
        for (let p = 0; p < obs.np; p++) { // 枚数约束（Hall 条件）：某组兵种已被恰好占满 → 其余棋子排除该组
          cnt.fill(0);
          let fixed = true;
          for (let i = p * PER; i < p * PER + PER; i++) { cnt[mask[i]]++; if (POP[mask[i]] > 1) fixed = false; }
          if (fixed) continue;
          for (let b = 1; b < 4096; b <<= 1) for (let m = 0; m < 4096; m++) if (m & b) cnt[m] += cnt[m ^ b];
          for (let m = 1; m < 4095; m++) if (cnt[m] && cnt[m] === CAP[m]) {
            for (let i = p * PER; i < p * PER + PER; i++) if (mask[i] & ~m) set(i, mask[i] & ~m);
          }
        }
      }
    }
    return { mask, moved, kills, attacks, rel };
  }

  // ================================================================ 抽样（在约束内做 Metropolis 换子）
  class Sampler {
    constructor(obs, know, rng, usePrior = true) {
      this.rng = rng;
      const n = this.n = obs.np * PER;
      this.mask = know.mask;
      this.type = new Int8Array(n);
      this.groups = [];
      this.lp = new Array(n);
      for (let p = 0; p < obs.np; p++) {
        const ids = [];
        for (let i = p * PER; i < p * PER + PER; i++) {
          if (POP[know.mask[i]] === 1) this.type[i] = lowType(know.mask[i]); else ids.push(i);
          this.lp[i] = usePrior ? PRIOR[i % PER].slice() : new Float64Array(12);
          if (usePrior && obs.types[i] < 0) this._behaviour(obs, know, i);
        }
        if (ids.length > 1) this.groups.push({ p, ids });
      }
      this.usePrior = usePrior;
      this.rel = Array.from({ length: n }, () => []);
      for (const e of know.rel) { // 只有双方都不确定时才需要在抽样中检查
        if (POP[know.mask[e.a]] === 1 || POP[know.mask[e.d]] === 1) continue;
        this.rel[e.a].push(e); this.rel[e.d].push(e);
      }
      for (const g of this.groups) this._match(g);
      this._repair();
      this.step(400 * Math.max(1, this.groups.length));
    }
    _behaviour(obs, know, i) { // 行为线索：主动碰子的不像工兵/炸弹；碰已显威的强子则像炸弹
      const lp = this.lp[i];
      for (const e of obs.log) {
        if (e.a !== i || e.d < 0) continue;
        let strong = false;
        for (const f of obs.log) { if (f === e) break; if ((f.a === e.d && f.res === WIN) || (f.d === e.d && f.res === LOSE)) strong = true; }
        if (strong) lp[BOMB] += 1.2; else { lp[BOMB] -= 0.8; lp[ENG] -= 0.7; lp[PAI] -= 0.2; }
      }
    }
    // 二分图匹配：给每个未知棋子一个掩码允许的兵种
    _match({ p, ids }) {
      const left = COUNTS.slice();
      for (let i = p * PER; i < p * PER + PER; i++) if (POP[this.mask[i]] === 1) left[this.type[i]]--;
      const holder = Array.from({ length: 12 }, () => []);
      const order = ids.slice().sort((a, b) => POP[this.mask[a]] - POP[this.mask[b]] || this.rng() - 0.5);
      const place = (i, seen) => {
        const ts = [];
        for (let t = 0; t < 12; t++) if ((this.mask[i] & bit(t)) && !(seen & bit(t))) ts.push(t);
        ts.sort((a, b) => this.lp[i][b] - this.lp[i][a] + (this.rng() - 0.5) * 2);
        for (const t of ts) if (holder[t].length < left[t]) { holder[t].push(i); return true; }
        for (const t of ts) {
          for (let k = 0; k < holder[t].length; k++) {
            const j = holder[t][k];
            holder[t][k] = i;
            if (place(j, seen | bit(t))) return true;
            holder[t][k] = j;
          }
        }
        return false;
      };
      for (const i of order) place(i, 0);
      for (let t = 0; t < 12; t++) for (const i of holder[t]) this.type[i] = t;
    }
    _bad(i) {
      let c = 0;
      for (const e of this.rel[i]) if (RES[this.type[e.a] * 12 + this.type[e.d]] !== e.res) c++;
      return c;
    }
    // 让棋子 i 改为兵种 t：在本方内部沿一条换子链腾挪，保持每子都在自己的可能范围内
    _force(g, i, t) {
      const T = this.type, old = T[i];
      if (old === t) return true;
      const prev = new Int8Array(12).fill(-1), via = new Int16Array(12).fill(-1), q = [t];
      prev[t] = t;
      while (q.length && prev[old] < 0) {
        const u = q.shift();
        const start = (this.rng() * g.ids.length) | 0;
        for (let k = 0; k < g.ids.length; k++) {
          const j = g.ids[(start + k) % g.ids.length];
          if (j === i || T[j] !== u) continue;
          for (let v = 0; v < 12; v++) if (prev[v] < 0 && (this.mask[j] & bit(v))) { prev[v] = u; via[v] = j; q.push(v); }
        }
      }
      if (prev[old] < 0) return false;
      for (let v = old; v !== t; v = prev[v]) T[via[v]] = v;
      T[i] = t;
      return true;
    }
    _repair() { // 消除尚未满足的碰子约束
      const T = this.type, rels = [];
      for (const g of this.groups) for (const i of g.ids) for (const e of this.rel[i]) if (e.a === i) rels.push(e);
      const group = i => this.groups.find(g => g.p === ((i / PER) | 0));
      for (let it = 0; it < 3000; it++) {
        const bad = rels.filter(e => RES[T[e.a] * 12 + T[e.d]] !== e.res);
        if (!bad.length) return true;
        const e = bad[(this.rng() * bad.length) | 0], pairs = [];
        for (let a = 0; a < 12; a++) if (this.mask[e.a] & bit(a)) for (let d = 0; d < 12; d++)
          if ((this.mask[e.d] & bit(d)) && RES[a * 12 + d] === e.res) pairs.push([a, d]);
        // 优先只动一边
        const near = pairs.filter(([a, d]) => a === T[e.a] || d === T[e.d]);
        const from = near.length && this.rng() < 0.7 ? near : pairs;
        const [a, d] = from[(this.rng() * from.length) | 0];
        this._force(group(e.a), e.a, a); this._force(group(e.d), e.d, d);
      }
      return false;
    }
    _mineFlag(p) { // 雷挨着旗的数量
      const o = p * PER, T = this.type;
      let f = -1, c = 0;
      for (let k = 0; k < PER; k++) if (HQ_SLOT[k] && T[o + k] === FLAG) f = k;
      if (f < 0) return 0;
      for (let k = 15; k < PER; k++) if (T[o + k] === MINE && SLOT_ADJ[f][k]) c++;
      return c;
    }
    step(m) {
      const { type: T, mask, rel, rng, groups } = this;
      if (!groups.length) return;
      for (let s = 0; s < m; s++) {
        const g = groups[s % groups.length], ids = g.ids;
        const i = ids[(rng() * ids.length) | 0], j = ids[(rng() * ids.length) | 0];
        const a = T[i], b = T[j];
        if ((s & 7) === 7) { // 偶尔三子轮换，避免两两互换走不通的死角
          const k = ids[(rng() * ids.length) | 0], c = T[k];
          if (a === b || b === c || a === c || !(mask[i] & (1 << b)) || !(mask[j] & (1 << c)) || !(mask[k] & (1 << a))) continue;
          const L = this.lp;
          let d = L[i][b] + L[j][c] + L[k][a] - L[i][a] - L[j][b] - L[k][c];
          if (this.usePrior) d -= 0.8 * this._mineFlag(g.p);
          T[i] = b; T[j] = c; T[k] = a;
          if (this.usePrior) d += 0.8 * this._mineFlag(g.p);
          if ((d < 0 && rng() >= Math.exp(d)) || this._bad(i) || this._bad(j) || this._bad(k)) { T[i] = a; T[j] = b; T[k] = c; }
          continue;
        }
        if (a === b || !(mask[i] & (1 << b)) || !(mask[j] & (1 << a))) continue;
        const heavy = a < 2 || b < 2;
        let d = this.lp[i][b] + this.lp[j][a] - this.lp[i][a] - this.lp[j][b];
        if (heavy && this.usePrior) d -= 0.8 * this._mineFlag(g.p);
        T[i] = b; T[j] = a;
        if (heavy && this.usePrior) d += 0.8 * this._mineFlag(g.p);
        if ((d < 0 && rng() >= Math.exp(d)) || (rel[i].length && this._bad(i)) || (rel[j].length && this._bad(j))) { T[i] = a; T[j] = b; }
      }
    }
    next() { this.step(60 * this.groups.length); return this.type; }
  }

  root.JQ = Object.assign(J, {
    makeRng, FORMATIONS, mirrorLayout: mirror, shuffleLayout, makeLayout, randomLayout, deduce, Sampler, RES, PRIOR, POP,
  });
})(typeof globalThis !== 'undefined' ? globalThis : self);
