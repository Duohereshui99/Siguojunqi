/* 四国军棋 · 规则引擎
 * 只负责规则：棋盘、走法、碰子、胜负、每一方能看到什么。不含任何界面或 AI 代码。
 * 浏览器里挂到 globalThis.JQ，Node 里同样可用（测试、自对弈）。
 */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- 棋子
  // 数值即大小：工兵 3 < 排长 4 < … < 司令 11；军旗、地雷、炸弹另行判定
  const FLAG = 0, MINE = 1, BOMB = 2, ENG = 3, PAI = 4, LIAN = 5, YING = 6,
    TUAN = 7, LV = 8, SHI = 9, JUN = 10, SI = 11;
  const NAMES = ['军旗', '地雷', '炸弹', '工兵', '排长', '连长', '营长', '团长', '旅长', '师长', '军长', '司令'];
  const CHARS = ['旗', '雷', '炸', '工', '排', '连', '营', '团', '旅', '师', '军', '司'];
  const COUNTS = [1, 3, 2, 3, 3, 3, 2, 2, 2, 2, 1, 1];
  const PER = 25; // 每方 25 子

  // 碰子结果：1 攻方胜  2 攻方亡  3 同归于尽
  const WIN = 1, LOSE = 2, BOTH = 3;
  function battle(a, d) {
    if (d === FLAG) return a === BOMB ? BOTH : WIN;
    if (a === BOMB || d === BOMB) return BOTH;
    if (d === MINE) return a === ENG ? WIN : LOSE;
    return a > d ? WIN : a < d ? LOSE : BOTH;
  }

  // ---------------------------------------------------------------- 棋盘
  // 每方 6 行 × 5 列：r=0 为前线，r=5 为底线；c 从该方自己的左手数起。
  const CAMP_RC = [[1, 1], [1, 3], [2, 2], [3, 1], [3, 3]];
  const HQ_RC = [[5, 1], [5, 3]];
  const isCampRC = (r, c) => CAMP_RC.some(q => q[0] === r && q[1] === c);
  const isHqRC = (r, c) => HQ_RC.some(q => q[0] === r && q[1] === c);

  // 布阵位（25 个，非行营），按 r、c 顺序；棋子编号 = 方 × 25 + 布阵位序号，因此编号不泄露兵种
  const SLOTS = [];
  for (let r = 0; r < 6; r++) for (let c = 0; c < 5; c++) if (!isCampRC(r, c)) SLOTS.push([r, c]);

  const boardCache = {};
  function getBoard(np) {
    if (boardCache[np]) return boardCache[np];
    const N = np === 4 ? 129 : 60;
    const nodes = [];
    const at = (p, r, c) => p * 30 + r * 5 + c;
    const mid = (i, j) => 120 + i * 3 + j; // 九宫：i 行 j 列（从上到下、从左到右）

    for (let p = 0; p < np; p++) {
      for (let r = 0; r < 6; r++) for (let c = 0; c < 5; c++) {
        let x, y;
        if (np === 4) {
          let dx = c - 2, dy = 3 + r;
          for (let k = 0; k < p; k++) [dx, dy] = [dy, -dx]; // 逆时针转 90°：下→右→上→左
          x = 8 + dx; y = 8 + dy;
        } else {
          x = p === 0 ? c : 4 - c;
          y = p === 0 ? 6 + r : 5 - r;
        }
        nodes.push({
          id: at(p, r, c), p, r, c, x, y,
          camp: isCampRC(r, c), hq: isHqRC(r, c),
        });
      }
    }
    if (np === 4) {
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
        nodes.push({ id: mid(i, j), p: -1, r: i, c: j, x: 6 + 2 * j, y: 6 + 2 * i, camp: false, hq: false });
    }

    const road = Array.from({ length: N }, () => new Set());
    const rail = Array.from({ length: N }, () => new Set());
    const link = (a, b, isRail) => {
      const g = isRail ? rail : road;
      g[a].add(b); g[b].add(a);
    };

    for (let p = 0; p < np; p++) {
      for (let r = 0; r < 6; r++) for (let c = 0; c < 5; c++) {
        const a = at(p, r, c);
        if (c < 4) link(a, at(p, r, c + 1), r === 0 || r === 4);
        if (r < 5) link(a, at(p, r + 1, c), r < 4 && (c === 0 || c === 4));
        if (isCampRC(r, c)) { // 行营连八方
          for (const [dr, dc] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) link(a, at(p, r + dr, c + dc), false);
        }
      }
    }

    // 铁路「直线」：同一条线上可一次走任意步；弯轨视为直线
    const tracks = [];
    const col = (p, c, out) => { // 某方第 c 列；out=true 由底向前线
      const a = [];
      for (let r = 4; r >= 0; r--) a.push(at(p, r, c));
      return out ? a : a.reverse();
    };
    for (let p = 0; p < np; p++) {
      tracks.push([0, 1, 2, 3, 4].map(c => at(p, 0, c)));
      tracks.push([0, 1, 2, 3, 4].map(c => at(p, 4, c)));
    }
    if (np === 4) {
      const midLine = { // 从下往上 / 从右往左 穿过九宫
        v: j => [mid(2, j), mid(1, j), mid(0, j)],
        h: i => [mid(i, 2), mid(i, 1), mid(i, 0)],
      };
      tracks.push([...col(0, 0, true), ...midLine.v(0), ...col(2, 4, false)]);
      tracks.push([at(0, 0, 2), ...midLine.v(1), at(2, 0, 2)]);
      tracks.push([...col(0, 4, true), ...midLine.v(2), ...col(2, 0, false)]);
      tracks.push([...col(1, 0, true), ...midLine.h(2), ...col(3, 4, false)]);
      tracks.push([at(1, 0, 2), ...midLine.h(1), at(3, 0, 2)]);
      tracks.push([...col(1, 4, true), ...midLine.h(0), ...col(3, 0, false)]);
      for (let p = 0; p < 4; p++) tracks.push([...col(p, 4, true), ...col((p + 1) % 4, 0, false)]); // 四角弯轨
    } else {
      tracks.push([...col(0, 0, true), ...col(1, 4, false)]);
      tracks.push([at(0, 0, 2), at(1, 0, 2)]);
      tracks.push([...col(0, 4, true), ...col(1, 0, false)]);
    }
    for (const t of tracks) for (let i = 1; i < t.length; i++) link(t[i - 1], t[i], true);
    for (let a = 0; a < N; a++) for (const b of rail[a]) road[a].delete(b);

    // rays[n]：从 n 出发沿铁路直线的各方向。skip 为与前面某方向重合的前缀长度（只需判空，不重复产生落点）
    const rays = Array.from({ length: N }, () => []);
    for (let n = 0; n < N; n++) {
      const cand = [];
      for (const t of tracks) {
        const i = t.indexOf(n);
        if (i < 0) continue;
        const f = t.slice(i + 1), b = t.slice(0, i).reverse();
        if (f.length) cand.push(f);
        if (b.length) cand.push(b);
      }
      cand.sort((a, b) => b.length - a.length);
      for (const c of cand) {
        let skip = 0;
        for (const e of rays[n]) {
          let k = 0;
          while (k < c.length && k < e.nodes.length && c[k] === e.nodes[k]) k++;
          skip = Math.max(skip, k);
        }
        if (skip < c.length) rays[n].push({ nodes: c, skip });
      }
    }

    const B = {
      np, N, nodes, tracks, rays,
      road: road.map(s => [...s]),
      rail: rail.map(s => [...s]),
      camp: Uint8Array.from(nodes, n => n.camp ? 1 : 0),
      hq: Uint8Array.from(nodes, n => n.hq ? 1 : 0),
      onRail: Uint8Array.from(rail, s => s.size ? 1 : 0),
      at, mid,
      home: (p, k) => at(p, SLOTS[k][0], SLOTS[k][1]),
      team: p => np === 4 ? p & 1 : p,
    };
    return (boardCache[np] = B);
  }

  // ---------------------------------------------------------------- 布阵
  function slotAllows(k, t) {
    const [r, c] = SLOTS[k];
    if (t === FLAG) return isHqRC(r, c);
    if (t === MINE) return r >= 4;
    if (t === BOMB) return r > 0;
    return true;
  }
  function layoutError(types) {
    if (!types || types.length !== PER) return '棋子数量不对';
    const n = new Array(12).fill(0);
    for (let k = 0; k < PER; k++) {
      const t = types[k];
      if (!(t >= 0 && t < 12)) return '存在未知棋子';
      n[t]++;
      if (!slotAllows(k, t)) {
        if (t === FLAG) return '军旗必须放在大本营';
        if (t === MINE) return '地雷只能放在最后两排';
        return '炸弹不能放在第一排';
      }
    }
    for (let t = 0; t < 12; t++) if (n[t] !== COUNTS[t]) return NAMES[t] + '数量不对';
    return null;
  }

  // ---------------------------------------------------------------- 对局
  // vis：'dark' 只见己方；'ally' 己方与盟友互见；'open' 全明
  const DRAW_ROUNDS = 31; // 连续 31 回合无碰子判和

  class Game {
    constructor({ np = 4, vis = 'dark', layouts, first = 0 }) {
      const B = this.B = getBoard(np);
      this.np = np; this.vis = vis;
      this.n = np * PER;
      this.type = new Int8Array(this.n);
      this.pos = new Int16Array(this.n);
      this.at = new Int16Array(B.N).fill(-1);
      this.shown = new Uint8Array(this.n); // 对所有人公开的棋子（亮出的军旗、已阵亡的司令）
      for (let p = 0; p < np; p++) {
        const err = layoutError(layouts[p]);
        if (err) throw new Error(`第 ${p} 方布阵无效：${err}`);
        for (let k = 0; k < PER; k++) {
          const id = p * PER + k, node = B.home(p, k);
          this.type[id] = layouts[p][k];
          this.pos[id] = node;
          this.at[node] = id;
        }
      }
      this.alive = new Array(np).fill(true);
      this.turn = first;
      this.ply = 0;
      this.quiet = 0;
      this.log = [];
      this.over = null;
    }

    owner(id) { return (id / PER) | 0; }
    team(p) { return this.B.team(p); }
    sees(p, q) { // p 能否看见 q 方的棋子
      return p === q || this.vis === 'open' || (this.vis === 'ally' && this.team(p) === this.team(q));
    }
    drawLimit() { return DRAW_ROUNDS * this.alive.filter(Boolean).length; }

    movable(id) {
      const t = this.type[id], n = this.pos[id];
      return n >= 0 && t !== FLAG && t !== MINE && !this.B.hq[n];
    }

    // 从 from 出发的合法落点 → Map(落点, 路径)
    movesFrom(from) {
      const out = new Map(), B = this.B, at = this.at;
      const id = at[from];
      if (id < 0 || !this.movable(id)) return out;
      const me = this.team(this.owner(id));
      const free = n => at[n] < 0;
      const hit = n => at[n] >= 0 && this.team(this.owner(at[n])) !== me && !B.camp[n];
      for (const n of B.road[from]) if (free(n) || hit(n)) out.set(n, [from, n]);
      if (!B.onRail[from]) return out;
      for (const { nodes } of B.rays[from]) {
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          if (free(n) || hit(n)) if (!out.has(n)) out.set(n, [from, ...nodes.slice(0, i + 1)]);
          if (!free(n)) break;
        }
      }
      if (this.type[id] === ENG) { // 工兵在铁路上可任意转弯
        const prev = new Map([[from, -1]]), q = [from];
        while (q.length) {
          const u = q.shift();
          for (const v of B.rail[u]) {
            if (prev.has(v)) continue;
            if (free(v)) { prev.set(v, u); q.push(v); }
            else if (hit(v)) prev.set(v, u);
            else continue;
            if (!out.has(v)) {
              const path = [v];
              for (let w = u; w >= 0; w = prev.get(w)) path.unshift(w);
              out.set(v, path);
            }
          }
        }
      }
      return out;
    }

    // 该走法是否只有工兵才能走出来（公开信息：旁人据此可断定它是工兵）
    engineerOnly(from, to) {
      const B = this.B;
      if (B.road[from].includes(to)) return false;
      for (const { nodes } of B.rays[from]) {
        for (const n of nodes) {
          if (n === to) return false;
          if (this.at[n] >= 0) break;
        }
      }
      return true;
    }

    allMoves(p) {
      const out = [];
      for (let id = p * PER; id < (p + 1) * PER; id++) {
        if (this.pos[id] < 0) continue;
        for (const to of this.movesFrom(this.pos[id]).keys()) out.push([this.pos[id], to]);
      }
      return out;
    }
    hasMove(p) {
      for (let id = p * PER; id < (p + 1) * PER; id++)
        if (this.pos[id] >= 0 && this.movesFrom(this.pos[id]).size) return true;
      return false;
    }

    play(from, to) {
      if (this.over) throw new Error('对局已结束');
      const a = this.at[from];
      if (a < 0 || this.owner(a) !== this.turn) throw new Error('不是当前行棋方的棋子');
      const path = this.movesFrom(from).get(to);
      if (!path) throw new Error('不合法的走法');
      const d = this.at[to];
      const ev = {
        n: this.ply, p: this.turn, a, from, to, path, d,
        eng: this.engineerOnly(from, to),
        res: 0,     // 0 移动  1 攻方胜  2 攻方亡  3 同归于尽
        flag: -1,   // 被扛旗的一方
        si: [],     // 本步阵亡司令的一方
        out: [],    // 本步出局：[{p, why:'flag'|'stuck'}]
      };
      this.at[from] = -1;
      if (d < 0) {
        this.at[to] = a; this.pos[a] = to; this.quiet++;
      } else {
        ev.res = battle(this.type[a], this.type[d]);
        this.quiet = 0;
        if (ev.res !== WIN) this._kill(a, ev);
        if (ev.res !== LOSE) this._kill(d, ev);
        if (ev.res === WIN) { this.at[to] = a; this.pos[a] = to; }
        else if (ev.res === BOTH) this.at[to] = -1;
        if (this.type[d] === FLAG) { ev.flag = this.owner(d); this.shown[d] = 1; }
      }
      this.ply++;
      this.log.push(ev);
      if (ev.flag >= 0) this._eliminate(ev.flag, 'flag', ev);
      this._advance(ev);
      return ev;
    }

    _kill(id, ev) {
      this.pos[id] = -1;
      if (this.type[id] === SI) { // 司令阵亡：亮军旗
        const p = this.owner(id);
        ev.si.push(p);
        this.shown[id] = 1;
        for (let k = p * PER; k < (p + 1) * PER; k++) if (this.type[k] === FLAG) this.shown[k] = 1;
      }
    }
    _eliminate(p, why, ev) {
      this.alive[p] = false;
      ev.out.push({ p, why });
      for (let id = p * PER; id < (p + 1) * PER; id++) {
        if (this.pos[id] >= 0) { this.at[this.pos[id]] = -1; this.pos[id] = -1; }
      }
    }
    _winner() {
      const t = new Set();
      for (let p = 0; p < this.np; p++) if (this.alive[p]) t.add(this.team(p));
      return t.size === 1 ? [...t][0] : -1;
    }
    _advance(ev) {
      let w = this._winner();
      while (w < 0) {
        do this.turn = (this.turn + 1) % this.np; while (!this.alive[this.turn]);
        if (this.hasMove(this.turn)) break;
        this._eliminate(this.turn, 'stuck', ev); // 无子可动
        w = this._winner();
      }
      if (w >= 0) this.over = { winner: w, why: ev.out[ev.out.length - 1].why };
      else if (this.quiet >= this.drawLimit()) this.over = { winner: -1, why: 'quiet' };
      if (this.over) ev.over = this.over;
    }

    // p 方的全部可见信息。AI 与界面都只拿这个对象，看不见的兵种一律是 -1
    observe(p) {
      const types = new Array(this.n);
      for (let i = 0; i < this.n; i++) types[i] = this.sees(p, this.owner(i)) || this.shown[i] ? this.type[i] : -1;
      return {
        np: this.np, vis: this.vis, me: p, turn: this.turn, ply: this.ply, quiet: this.quiet,
        limit: this.drawLimit(), alive: this.alive.slice(), types, pos: Array.from(this.pos),
        log: this.log.map(e => ({ p: e.p, a: e.a, d: e.d, from: e.from, to: e.to, eng: e.eng, res: e.res, flag: e.flag, si: e.si, out: e.out })),
      };
    }

    snapshot() {
      return {
        type: Array.from(this.type), pos: Array.from(this.pos), shown: Array.from(this.shown),
        alive: this.alive.slice(), turn: this.turn, ply: this.ply, quiet: this.quiet,
        logLen: this.log.length, over: this.over,
      };
    }
    restore(s) {
      this.type.set(s.type); this.pos.set(s.pos); this.shown.set(s.shown);
      this.at.fill(-1);
      for (let i = 0; i < this.n; i++) if (this.pos[i] >= 0) this.at[this.pos[i]] = i;
      this.alive = s.alive.slice(); this.turn = s.turn; this.ply = s.ply; this.quiet = s.quiet;
      this.log.length = s.logLen; this.over = s.over;
    }
  }

  root.JQ = Object.assign(root.JQ || {}, {
    FLAG, MINE, BOMB, ENG, PAI, LIAN, YING, TUAN, LV, SHI, JUN, SI,
    NAMES, CHARS, COUNTS, PER, WIN, LOSE, BOTH, SLOTS, DRAW_ROUNDS,
    battle, getBoard, slotAllows, layoutError, Game,
  });
})(typeof globalThis !== 'undefined' ? globalThis : self);
