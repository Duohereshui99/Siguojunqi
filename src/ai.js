/* 四国军棋 · AI 搜索
 * 输入只有 Game.observe(p) 的结果：看不见的兵种是 -1，AI 无从偷看。
 * 暗棋：对抽样出的多套可能局面分别搜索再取平均；明棋：直接 alpha-beta 深搜。
 */
(function (root) {
  'use strict';
  const J = root.JQ;
  const { FLAG, MINE, BOMB, ENG, PAI, SI, COUNTS, PER, WIN, LOSE, BOTH, SLOTS, RES, getBoard, deduce, Sampler, makeRng } = J;

  // 估值参数。BASE 为手工初值，PARAMS 由自对弈调校得出（tools/tune.js）
  const BASE = {
    val: [0, 14, 36, 17, 6, 9, 15, 23, 35, 53, 80, 108],
    domBase: 0.8, domGain: 0.4,   // 子力随对方剩余兵力浮动
    flag: 260,                    // 扛掉一家军旗的额外价值（该家余子另计）
    att: 0.17, attPow: 1.15,      // 对可吃目标的牵引
    dan: 0.10, danPow: 1.6,       // 对克星的回避
    flagPull: 26, flagPow: 0.9,   // 逼近敌旗
    guard: 0.9,                   // 优先对付逼近己方军旗的敌子
    camp: 3.5, campFlag: 4,       // 占行营；旗侧行营更值钱
    mineFlag: 16,                 // 旗侧地雷的附加价值
    cover: 5,                     // 旗侧留子
    hide: 0.35,                   // 对手看不出价值的子，受到的威胁打折后的下限
    rail: 1,                      // 占铁路
    stay: 1.5,                    // 后两排未动过的子一动就露底
    info: 1.5,                    // 碰暗子能换来情报
    show: 0,                      // 尚未暴露的强子主动碰子的代价
  };
  // 各棋盘的调校结果；明棋先沿用同一棋盘的暗棋参数
  const PARAMS = {
    dark2: /*dark2*/{ val: [0, 25.9, 37.7, 26.3, 7.78, 8.74, 15.6, 22.7, 33.9, 39.9, 82.3, 162], domBase: 0.602, domGain: 0.564, flag: 303, att: 0.202, attPow: 1.57, dan: 0.0743, danPow: 1.84, flagPull: 24.7, flagPow: 1.14, guard: 0.954, camp: 1.46, campFlag: 5.2, mineFlag: 27.8, cover: 5.63, hide: 0.268, rail: 1.33, stay: 1.77, info: 1.14, show: 2.25 }/**/,
    dark4: /*dark4*/{ val: [0, 18.6, 33.3, 16.9, 7.74, 9.88, 16.3, 23.9, 29.4, 38.3, 92.1, 140], domBase: 0.568, domGain: 0.522, flag: 297, att: 0.218, attPow: 1.62, dan: 0.068, danPow: 1.84, flagPull: 31.5, flagPow: 1.29, guard: 1.16, camp: 2.02, campFlag: 5.03, mineFlag: 24.1, cover: 6.24, hide: 0.302, rail: 1.15, stay: 1.75, info: 1.91 }/**/,
    open2: /*open2*/{ val: [0, 23, 32.7, 29.4, 9.11, 8.19, 14.3, 17, 25.8, 48.3, 73, 126], domBase: 0.429, domGain: 0.515, flag: 305, att: 0.192, attPow: 1.28, dan: 0.078, danPow: 1.48, flagPull: 18.3, flagPow: 1.22, guard: 0.97, camp: 1.41, campFlag: 5.53, mineFlag: 30.3, cover: 3.93, hide: 0.218, rail: 1.08, stay: 2.06, info: 1.01, show: 1.98 }/**/,
    open4: /*open4*/{ val: [0, 21.4, 27.9, 22.8, 6.39, 9.96, 14.2, 15.4, 25.2, 39.7, 70.4, 121], domBase: 0.418, domGain: 0.397, flag: 296, att: 0.213, attPow: 1.72, dan: 0.0824, danPow: 1.97, flagPull: 48.5, flagPow: 1.65, guard: 0.907, camp: 1.6, campFlag: 4.48, mineFlag: 25.8, cover: 5.62, hide: 0.287, rail: 1.33, stay: 1.42, info: 2.09, show: 0 }/**/,
  };
  const paramsOf = (np, dark, over) => ({ ...BASE, ...PARAMS[(dark ? 'dark' : 'open') + np], ...over });
  const WINV = 1e5;

  function makeCore(np) {
    const B = getBoard(np), N = B.N, NP = np * PER;
    const road = B.road.map(a => Uint8Array.from(a));
    const rail = B.rail.map(a => Uint8Array.from(a));
    const rays = B.rays.map(rs => rs.map(r => ({ v: Uint8Array.from(r.nodes), s: r.skip })));
    const { camp, hq, onRail } = B;
    const team = Uint8Array.from({ length: np }, (_, p) => B.team(p));
    const own = Uint8Array.from({ length: NP }, (_, i) => (i / PER) | 0);
    const tm = Uint8Array.from(own, p => team[p]);

    const at = new Int16Array(N), pos = new Int16Array(NP), typ = new Int8Array(NP), base = new Int32Array(NP);
    const alive = new Uint8Array(np);
    const pst = new Float32Array(24 * N), V = [new Float32Array(12), new Float32Array(12)];
    let P = BASE, turn = 0, ev = 0, winner = -1, sp = 0, nodes = 0, h1 = 0, h2 = 0;

    // ---- 走法栈
    const MAXP = 64, MAXM = 1024;
    const L = Array.from({ length: MAXP }, () => new Int32Array(MAXM));
    const S = Array.from({ length: MAXP }, () => new Float32Array(MAXM));
    const sId = new Int16Array(MAXP), sFrom = new Int16Array(MAXP), sTo = new Int16Array(MAXP), sD = new Int16Array(MAXP),
      sTurn = new Int8Array(MAXP), sEl = new Int8Array(MAXP), sEv = new Float64Array(MAXP), sH1 = new Int32Array(MAXP), sH2 = new Int32Array(MAXP);
    const elPos = Array.from({ length: MAXP }, () => new Int16Array(PER));

    // ---- Zobrist
    const zr = makeRng(77), z1 = new Int32Array(np * 12 * N), z2 = new Int32Array(np * 12 * N), t1 = new Int32Array(np), t2 = new Int32Array(np);
    for (let i = 0; i < z1.length; i++) { z1[i] = (zr() * 4294967296) | 0; z2[i] = (zr() * 4294967296) | 0; }
    for (let i = 0; i < np; i++) { t1[i] = (zr() * 4294967296) | 0; t2[i] = (zr() * 4294967296) | 0; }
    const zi = (id, n) => (own[id] * 12 + typ[id]) * N + n;

    function setPosition(obs) {
      at.fill(-1);
      for (let i = 0; i < NP; i++) { pos[i] = obs.pos[i]; if (pos[i] >= 0) at[pos[i]] = i; }
      for (let p = 0; p < np; p++) alive[p] = obs.alive[p] ? 1 : 0;
      turn = obs.turn; winner = -1; sp = 0; st.fill(0);
    }
    function setTypes(types) {
      for (let i = 0; i < NP; i++) { typ[i] = types[i]; base[i] = (tm[i] * 12 + typ[i]) * N; }
    }
    function resetEval(salt = 0) { // salt：不同抽样局面的置换表互不干扰
      ev = 0; h1 = t1[turn] ^ Math.imul(salt, 0x9E3779B1); h2 = t2[turn] ^ Math.imul(salt, 0x85EBCA6B);
      for (let i = 0; i < NP; i++) if (pos[i] >= 0) {
        ev += (tm[i] ? -1 : 1) * pst[base[i] + pos[i]];
        h1 ^= z1[zi(i, pos[i])]; h2 ^= z2[zi(i, pos[i])];
      }
    }

    // ---------------------------------------------------------------- 走子
    function make(id, to) {
      const f = pos[id], d = at[to], s = sp++, sg = tm[id] ? -1 : 1, b = base[id];
      sId[s] = id; sFrom[s] = f; sTo[s] = to; sD[s] = d; sTurn[s] = turn; sEl[s] = -1; sEv[s] = ev; sH1[s] = h1; sH2[s] = h2;
      sSt[s] = st[id];
      if (d >= 0) st[id] = 2; else if (!st[id]) st[id] = 1;
      at[f] = -1;
      let k = zi(id, f); h1 ^= z1[k]; h2 ^= z2[k];
      if (d < 0) {
        at[to] = id; pos[id] = to; ev += sg * (pst[b + to] - pst[b + f]);
        k = zi(id, to); h1 ^= z1[k]; h2 ^= z2[k];
      } else {
        const r = RES[typ[id] * 12 + typ[d]];
        if (r !== LOSE) { pos[d] = -1; ev += sg * pst[base[d] + to]; k = zi(d, to); h1 ^= z1[k]; h2 ^= z2[k]; }
        if (r === WIN) {
          at[to] = id; pos[id] = to; ev += sg * (pst[b + to] - pst[b + f]);
          k = zi(id, to); h1 ^= z1[k]; h2 ^= z2[k];
        } else {
          pos[id] = -1; ev -= sg * pst[b + f];
          if (r === BOTH) at[to] = -1;
        }
        if (typ[d] === FLAG) { // 扛旗：该方全部离场
          const p = own[d], e = elPos[s];
          sEl[s] = p; alive[p] = 0;
          for (let q = 0; q < PER; q++) {
            const i = p * PER + q, n = pos[i];
            e[q] = n;
            if (n >= 0) { ev += sg * pst[base[i] + n]; at[n] = -1; pos[i] = -1; k = zi(i, n); h1 ^= z1[k]; h2 ^= z2[k]; }
          }
          winner = tm[id];
          for (let q = 0; q < np; q++) if (alive[q] && team[q] !== tm[id]) winner = -1;
        }
      }
      h1 ^= t1[turn]; h2 ^= t2[turn];
      do turn = turn + 1 === np ? 0 : turn + 1; while (!alive[turn]);
      h1 ^= t1[turn]; h2 ^= t2[turn];
    }
    function unmake() {
      const s = --sp, id = sId[s], f = sFrom[s], to = sTo[s], d = sD[s];
      turn = sTurn[s]; ev = sEv[s]; h1 = sH1[s]; h2 = sH2[s]; winner = -1;
      if (sEl[s] >= 0) {
        const p = sEl[s], e = elPos[s];
        alive[p] = 1;
        for (let q = 0; q < PER; q++) if (e[q] >= 0) { pos[p * PER + q] = e[q]; at[e[q]] = p * PER + q; }
      }
      pos[id] = f; at[f] = id; at[to] = d; st[id] = sSt[s];
      if (d >= 0) pos[d] = to;
    }

    // ---------------------------------------------------------------- 信息约束
    // bel[d*12+t]：就攻方所知，用兵种 t 去碰棋子 d 是否划算。不划算的碰子搜索中双方都不考虑，
    // 免得把「恰好知道对方是什么」当成既成事实。belM 为 d 在搜索中移动过之后的版本；
    // st：0 原地未动  1 搜索中移动过  2 搜索中碰赢过（已暴露，不再过滤）
    const bel = new Uint8Array(NP * 12), belM = new Uint8Array(NP * 12), st = new Uint8Array(NP), sSt = new Uint8Array(MAXP);
    let useBel = false;
    const would = (d, t) => st[d] === 2 || (st[d] ? belM : bel)[d * 12 + t] === 1;

    // ---------------------------------------------------------------- 走法生成
    const stamp = new Int32Array(N), queue = new Int16Array(N);
    let tick = 0;
    // mode 0：只要不亏的碰子  1：再加移动  2：根节点，全部合法走法
    function gen(p, mode, mv, sc) {
      let n = 0;
      const me = team[p];
      for (let id = p * PER, end = id + PER; id < end; id++) {
        const f = pos[id];
        if (f < 0) continue;
        const t = typ[id];
        if (t < 2 || hq[f]) continue;
        const b = base[id], vf = pst[b + f], t12 = t * 12;
        const rd = road[f];
        for (let i = 0; i < rd.length; i++) {
          const v = rd[i], o = at[v];
          if (o < 0) { if (mode) { mv[n] = id << 8 | v; sc[n++] = pst[b + v] - vf; } }
          else if (tm[o] !== me && !camp[v] && (!useBel || mode === 2 || would(o, t))) {
            const r = RES[t12 + typ[o]];
            if (r === WIN) { mv[n] = id << 8 | v; sc[n++] = pst[base[o] + v] + 1000; }
            else if (r === BOTH) { const g = pst[base[o] + v] - vf; if (g > -4 || mode === 2) { mv[n] = id << 8 | v; sc[n++] = g + 1000; } }
            else if (mode === 2) { mv[n] = id << 8 | v; sc[n++] = -vf; }
          }
        }
        if (!onRail[f]) continue;
        if (t !== ENG) {
          const rs = rays[f];
          for (let q = 0; q < rs.length; q++) {
            const ray = rs[q].v, skip = rs[q].s;
            for (let i = 0; i < ray.length; i++) {
              const v = ray[i], o = at[v];
              if (o < 0) { if (mode && i >= skip) { mv[n] = id << 8 | v; sc[n++] = pst[b + v] - vf; } continue; }
              if (i >= skip && tm[o] !== me && (!useBel || mode === 2 || would(o, t))) {
                const r = RES[t12 + typ[o]];
                if (r === WIN) { mv[n] = id << 8 | v; sc[n++] = pst[base[o] + v] + 1000; }
                else if (r === BOTH) { const g = pst[base[o] + v] - vf; if (g > -4 || mode === 2) { mv[n] = id << 8 | v; sc[n++] = g + 1000; } }
                else if (mode === 2) { mv[n] = id << 8 | v; sc[n++] = -vf; }
              }
              break;
            }
          }
        } else {
          const k = ++tick;
          let qh = 0, qt = 0;
          queue[qt++] = f; stamp[f] = k;
          while (qh < qt) {
            const ra = rail[queue[qh++]];
            for (let i = 0; i < ra.length; i++) {
              const v = ra[i];
              if (stamp[v] === k) continue;
              stamp[v] = k;
              const o = at[v];
              if (o < 0) { queue[qt++] = v; if (mode) { mv[n] = id << 8 | v; sc[n++] = pst[b + v] - vf; } }
              else if (tm[o] !== me && (!useBel || mode === 2 || would(o, t))) {
                const r = RES[t12 + typ[o]];
                if (r === WIN) { mv[n] = id << 8 | v; sc[n++] = pst[base[o] + v] + 1000; }
                else if (r === BOTH) { const g = pst[base[o] + v] - vf; if (g > -4 || mode === 2) { mv[n] = id << 8 | v; sc[n++] = g + 1000; } }
                else if (mode === 2) { mv[n] = id << 8 | v; sc[n++] = -vf; }
              }
            }
          }
        }
      }
      return n;
    }
    function pick(mv, sc, i, n) { // 选择排序一步
      let b = i;
      for (let j = i + 1; j < n; j++) if (sc[j] > sc[b]) b = j;
      if (b !== i) { const m = mv[b], s = sc[b]; mv[b] = mv[i]; sc[b] = sc[i]; mv[i] = m; sc[i] = s; }
      return mv[i];
    }

    // ---------------------------------------------------------------- 估值表
    const INF = 48;
    const enter = new Uint8Array(N), bq = Array.from({ length: INF + 8 }, () => new Int16Array(N)), bl = new Int32Array(INF + 8);
    const distN = new Uint8Array(NP * N), distE = new Uint8Array(NP * N);
    // 各点走到 target 约需几步（铁路一步直达；有子挡路加价）
    function bfs(target, out, off, eng) {
      out.fill(INF, off, off + N); bl.fill(0);
      out[off + target] = 0; bq[0][bl[0]++] = target;
      for (let c = 0; c < INF; c++) for (let q = 0; q < bl[c]; q++) {
        const u = bq[c][q];
        if (out[off + u] !== c || (u !== target && hq[u])) continue;
        const nd = c + (u === target ? 1 : enter[u]);
        if (nd >= INF) continue;
        const relax = v => { if (nd < out[off + v]) { out[off + v] = nd; bq[nd][bl[nd]++] = v; } };
        for (let i = 0; i < road[u].length; i++) relax(road[u][i]);
        if (!onRail[u]) continue;
        if (!eng) {
          for (let k = 0; k < rays[u].length; k++) {
            const ray = rays[u][k].v;
            for (let i = 0; i < ray.length; i++) { relax(ray[i]); if (at[ray[i]] >= 0) break; }
          }
        } else {
          const k = ++tick;
          let qh = 0, qt = 0;
          queue[qt++] = u; stamp[u] = k;
          while (qh < qt) {
            const ra = rail[queue[qh++]];
            for (let i = 0; i < ra.length; i++) {
              const v = ra[i];
              if (stamp[v] === k) continue;
              stamp[v] = k; relax(v);
              if (at[v] < 0) queue[qt++] = v;
            }
          }
        }
      }
    }
    // pMine[id]：该子是地雷/军旗的概率（对普通棋子而言是硬障碍）
    function buildDist(pMine) {
      for (let n = 0; n < N; n++) {
        const o = at[n];
        enter[n] = o < 0 ? 1 : camp[n] ? 3 : Math.round(2 + 4 * pMine[o]);
      }
      for (let i = 0; i < NP; i++) {
        if (pos[i] < 0) continue;
        bfs(pos[i], distN, i * N, false);
        if (pMine[i] > 0.02) bfs(pos[i], distE, i * N, true);
      }
    }
    const decay = (pow, out) => { for (let d = 0; d < 64; d++) out[d] = d >= INF ? 0 : Math.pow(Math.max(1, d), -pow); return out; };
    const dA = new Float32Array(64), dD = new Float32Array(64), dF = new Float32Array(64), dG = new Float32Array(64);

    function setParams(p) { P = p; decay(P.attPow, dA); decay(P.danPow, dD); decay(P.flagPow, dF); decay(1, dG); }
    setParams(BASE);

    const cntT = [new Uint8Array(12), new Uint8Array(12)], flagOf = new Int16Array(np);
    const gain = new Float32Array(NP * 12); // gain[i*12+t]：就对方所知，用兵种 t 碰棋子 i 的期望得失
    function buildValues() {
      cntT[0].fill(0); cntT[1].fill(0); flagOf.fill(-1);
      for (let i = 0; i < NP; i++) if (pos[i] >= 0) { cntT[tm[i]][typ[i]]++; if (typ[i] === FLAG) flagOf[own[i]] = pos[i]; }
      for (let T = 0; T < 2; T++) { // 子力价值：能吃的越多越值钱
        const foe = cntT[1 - T], v = V[T];
        let tot = 0;
        for (let t = BOMB; t <= SI; t++) tot += foe[t];
        let below = 0;
        for (let t = 0; t <= SI; t++) {
          let k = 1;
          if (t >= ENG) { k = P.domBase + P.domGain * (tot ? (below + 0.5 * foe[t]) / tot : 1); below += foe[t]; }
          v[t] = P.val[t] * k;
        }
        if (foe[MINE]) v[ENG] *= cntT[T][ENG] === 1 ? 1.5 : cntT[T][ENG] === 2 ? 1.15 : 1; // 工兵稀缺时更珍贵
        v[FLAG] = P.flag;
      }
    }
    const expo = [new Float32Array(144), new Float32Array(144)]; // expo[T][t*12+te]：T 方兵种 t 会被敌兵种 te 主动攻击的比例
    function trueGain() { // 全明：得失即真实结果
      for (let i = 0; i < NP; i++) {
        const t = typ[i], vd = V[tm[i]][t], va = V[1 - tm[i]];
        for (let a = 2; a < 12; a++) { const r = RES[a * 12 + t]; gain[i * 12 + a] = r === WIN ? vd : r === BOTH ? vd - va[a] : -va[a]; }
      }
    }
    function buildEval() {
      for (let T = 0; T < 2; T++) {
        const x = expo[T]; x.fill(0);
        for (let i = 0; i < NP; i++) if (tm[i] === T && pos[i] >= 0) for (let te = 2; te < 12; te++) if (gain[i * 12 + te] > 0) x[typ[i] * 12 + te] += 1 / cntT[T][typ[i]];
      }
      const flagN = [];
      for (let p = 0; p < np; p++) if (flagOf[p] >= 0) flagN.push([team[p], flagOf[p]]);
      for (let T = 0; T < 2; T++) for (let t = 0; t < 12; t++) {
        const o = (T * 12 + t) * N, v = V[T][t];
        for (let n = 0; n < N; n++) pst[o + n] = v;
        if (t >= 2) for (let n = 0; n < N; n++) {
          if (camp[n]) pst[o + n] += t >= 6 || t === BOMB ? P.camp : P.camp * 0.5;
          if (hq[n]) pst[o + n] -= v * 0.5; // 进了大本营就动不了
          else if (onRail[n] && t >= ENG) pst[o + n] += P.rail;
        }
      }
      for (const [T, f] of flagN) { // 旗侧：雷更值钱、要留守子、要占住旁边的行营
        const nb = [...road[f], ...rail[f]];
        for (const n of nb) {
          for (let t = 1; t < 12; t++) pst[(T * 12 + t) * N + n] += t === MINE ? P.mineFlag : P.cover;
          for (const m of road[n]) if (camp[m]) for (let t = 2; t < 12; t++) pst[(T * 12 + t) * N + m] += P.campFlag * 0.5;
        }
      }
      for (let e = 0; e < NP; e++) { // 每个敌子对我方各兵种的吸引与威胁
        const ne = pos[e];
        if (ne < 0) continue;
        const T = 1 - tm[e], te = typ[e], ve = V[1 - T][te], mob = te >= 2 && !hq[ne], off = e * N;
        let near = 0;
        if (mob) for (const [q, f] of flagN) if (q === T) { const fi = at[f]; near = Math.max(near, dG[distN[fi * N + ne]]); }
        let flagSide = false;
        if (te === MINE) for (const [q, f] of flagN) if (q !== T && (road[f].includes(ne))) flagSide = true;
        for (let t = 2; t < 12; t++) {
          if (!cntT[T][t]) continue;
          const o = (T * 12 + t) * N, vt = V[T][t];
          let D = distN, a = 0, b = 0, dec = dA;
          if (te === FLAG) { a = t === BOMB ? P.flagPull * 0.4 : P.flagPull; dec = dF; if (t === ENG) D = distE; }
          else {
            const g = gain[e * 12 + t]; // 牵引与威胁都按各方所知计算，不用抽样真值，免得 AI「恰好」绕开看不见的雷和炸弹
            if (g > 0) a = g * P.att;
            if (te === MINE && t === ENG) { D = distE; if (flagSide) a += 14 * P.att; }
            if (camp[ne]) a *= 0.35;
            a *= 1 + P.guard * near;
            if (mob) {
              const q = RES[te * 12 + t];
              if (q === WIN) b = vt * P.dan; else if (q === BOTH) b = Math.max(0, vt - ve) * P.dan;
              if (b) b *= P.hide + (1 - P.hide) * expo[T][t * 12 + te];
            }
          }
          if (a) for (let n = 0; n < N; n++) pst[o + n] += a * dec[D[off + n]];
          if (b) for (let n = 0; n < N; n++) if (!camp[n]) pst[o + n] -= b * dD[distN[off + n]];
        }
      }
    }

    // ---------------------------------------------------------------- 静态搜索（只看碰子）
    function qs(alpha, beta, depth) {
      nodes++;
      const me = team[turn];
      if (winner >= 0) return winner === me ? WINV - sp : -WINV + sp;
      let best = me ? -ev : ev;
      if (depth <= 0 || best >= beta) return best;
      if (best > alpha) alpha = best;
      const mv = L[sp], sc = S[sp], n = gen(turn, 0, mv, sc), stand = best;
      for (let i = 0; i < n; i++) {
        const m = pick(mv, sc, i, n);
        if (stand + sc[i] - 1000 + 12 < alpha) break;
        make(m >> 8, m & 255);
        const v = team[turn] === me ? qs(alpha, beta, depth - 1) : -qs(-beta, -alpha, depth - 1);
        unmake();
        if (v > best) { best = v; if (v > alpha) { alpha = v; if (v >= beta) return v; } }
      }
      return best;
    }

    // 我方走完一步之后的局面价值：依次考察各敌家能否得手
    function reply(me, depth) {
      const T = team[me], sg = T ? -1 : 1;
      if (winner >= 0) return winner === T ? WINV : -WINV;
      let v = sg * ev, first = true;
      const t0 = turn, h01 = h1, h02 = h2;
      for (let p = turn; p !== me;) {
        if (team[p] !== T) {
          turn = p;
          const mv = L[sp], sc = S[sp], n = gen(p, 0, mv, sc);
          for (let i = 0; i < n; i++) {
            const m = pick(mv, sc, i, n), id = m >> 8, to = m & 255, d = at[to];
            if (sg * ev - (sc[i] - 1000) - 12 > v) break;
            if (!first && own[d] !== me) continue; // 盟友还有一步可以自救
            make(id, to);
            const x = team[turn] === T ? qs(-1e9, 1e9, depth) : -qs(-1e9, 1e9, depth);
            unmake();
            if (x < v) v = x;
          }
          first = false;
        }
        do p = p + 1 === np ? 0 : p + 1; while (!alive[p]);
      }
      turn = t0; h1 = h01; h2 = h02;
      return v;
    }

    // ---------------------------------------------------------------- alpha-beta
    const TT = 1 << 19, ttK = new Int32Array(TT), ttM = new Int32Array(TT), ttV = new Float32Array(TT), ttD = new Int8Array(TT), ttF = new Uint8Array(TT);
    const killer = new Int32Array(MAXP * 2), hist = new Float32Array(NP * 256);
    let stop = Infinity, abort = false;
    const now = () => performance.now();
    function clearTT() { ttD.fill(-1); ttF.fill(0); killer.fill(0); hist.fill(0); }

    function ab(depth, alpha, beta) {
      const me = team[turn];
      if (winner >= 0) return winner === me ? WINV - sp : -WINV + sp;
      if (depth <= 0) return qs(alpha, beta, 6);
      if ((++nodes & 1023) === 0 && now() > stop) abort = true;
      if (abort) return 0;
      const slot = h1 & (TT - 1);
      let hm = 0;
      if (ttF[slot] && ttK[slot] === h2) {
        hm = ttM[slot];
        if (ttD[slot] >= depth) {
          const v = ttV[slot], f = ttF[slot];
          if (f === 3 || (f === 1 && v >= beta) || (f === 2 && v <= alpha)) return v;
        }
      }
      const mv = L[sp], sc = S[sp], n = gen(turn, 1, mv, sc);
      if (!n) return (me ? -ev : ev) - 50; // 近似：无子可动
      const k0 = killer[sp * 2], k1 = killer[sp * 2 + 1];
      for (let i = 0; i < n; i++) {
        const m = mv[i];
        if (m === hm) sc[i] = 1e7;
        else if (sc[i] < 900) sc[i] += (m === k0 ? 300 : m === k1 ? 250 : 0) + Math.min(200, hist[(m >> 8) * 256 + (m & 255)]);
      }
      const a0 = alpha;
      let best = -1e9, bm = 0;
      for (let i = 0; i < n; i++) {
        const m = pick(mv, sc, i, n), id = m >> 8, to = m & 255, quiet = at[to] < 0;
        make(id, to);
        const same = team[turn] === me;
        let v;
        const red = quiet && depth >= 2 && i >= 6 ? (i >= 24 && depth >= 3 ? 2 : 1) : 0; // 靠后的静步减深
        const call = (d, a, b) => same ? ab(d, a, b) : -ab(d, -b, -a);
        if (i === 0) v = call(depth - 1, alpha, beta);
        else {
          v = call(depth - 1 - red, alpha, alpha + 0.01);
          if (v > alpha && red && !abort) v = call(depth - 1, alpha, alpha + 0.01);
          if (v > alpha && v < beta && !abort) v = call(depth - 1, alpha, beta);
        }
        unmake();
        if (abort) return 0;
        if (v > best) {
          best = v; bm = m;
          if (v > alpha) {
            alpha = v;
            if (v >= beta) {
              if (quiet) {
                if (killer[sp * 2] !== m) { killer[sp * 2 + 1] = killer[sp * 2]; killer[sp * 2] = m; }
                hist[id * 256 + to] += depth * depth;
              }
              break;
            }
          }
        }
      }
      ttK[slot] = h2; ttM[slot] = bm; ttV[slot] = best; ttD[slot] = depth; ttF[slot] = best >= beta ? 1 : best > a0 ? 3 : 2;
      return best;
    }

    return {
      B, N, NP, at, pos, typ, own, tm, team, V, pst, base, bel, belM, L, S, alive,
      setPosition, setTypes, resetEval, setParams, buildDist, buildValues, trueGain, buildEval, gain, make, unmake, gen, pick, qs, reply, ab, clearTT,
      get ev() { return ev; }, get turn() { return turn; }, get winner() { return winner; },
      get nodes() { return nodes; }, set nodes(v) { nodes = v; },
      get aborted() { return abort; },
      setStop(t) { stop = t; abort = false; },
      setBelief(on) { useBel = on; },
    };
  }
  const cores = {};
  const core = np => cores[np] || (cores[np] = makeCore(np));

  // ================================================================ 决策
  const LEVELS = [null,
    { name: '入门', smart: false, prior: false, samples: 3, reply: false, noise: 14, openDepth: 1, openNoise: 14, ms: 60 },
    { name: '普通', smart: true, prior: false, samples: 6, reply: true, depth: 1, noise: 4, openDepth: 2, openNoise: 4, ms: 150 },
    { name: '困难', smart: true, prior: true, samples: 16, reply: true, depth: 3, belief: true, noise: 2, openDepth: 4, openNoise: 0, ms: 500 },
    { name: '大师', smart: true, prior: true, samples: 60, reply: true, depth: 5, belief: true, deep: { k: 12, depth: 9, samples: 32, margin: 8, mix: 0.3 }, noise: 0, openDepth: 12, openNoise: 0, ms: 1500 },
  ];

  // 就攻方 A 的所知（w[t]：目标为兵种 t 的权重），用每个兵种去碰目标 i 是否划算
  function fillBelief(C, i, w, theta) {
    const Vd = C.V[C.tm[i]], Va = C.V[1 - C.tm[i]];
    for (let v = 0; v < 2; v++) {
      const out = v ? C.belM : C.bel;
      let tot = 0;
      for (let t = v ? 2 : 0; t < 12; t++) tot += w[t];
      for (let te = 2; te < 12; te++) {
        let g = 0;
        for (let t = v ? 2 : 0; t < 12; t++) if (w[t]) {
          const r = RES[te * 12 + t];
          g += w[t] * (r === WIN ? Vd[t] : r === BOTH ? Vd[t] - Va[te] : -Va[te]);
        }
        out[i * 12 + te] = !tot || g / tot > theta ? 1 : 0;
        if (!v) C.gain[i * 12 + te] = tot ? g / tot : 0;
      }
    }
  }
  // 敌方眼中我方（含盟友）各子：由公开战报 + 本次抽样中敌方自己的兵种推得
  function foeBeliefs(C, pub, theta) {
    const w = new Float64Array(12);
    for (const q of pub) {
      if (C.pos[q.id] < 0) continue;
      let m = q.mask;
      for (const [x, attacker, res] of q.fights) {
        const tx = C.typ[x];
        let k = 0;
        for (let t = 0; t < 12; t++) if ((attacker ? t >= 2 && RES[t * 12 + tx] : tx >= 2 && RES[tx * 12 + t]) === res) k |= 1 << t;
        m &= k;
      }
      if (!m) m = q.mask;
      for (let t = 0; t < 12; t++) w[t] = m & (1 << t) ? q.w[t] : 0;
      fillBelief(C, q.id, w, theta);
    }
  }
  function publicView(obs, C, T) {
    const out = [];
    for (let i = 0; i < C.NP; i++) {
      if (C.tm[i] !== T || obs.pos[i] < 0) continue;
      let mask = 0;
      for (let t = 0; t < 12; t++) if (J.slotAllows(i % PER, t)) mask |= 1 << t;
      const fights = [];
      for (const e of obs.log) {
        if (e.a === i) { mask &= ~3; if (e.eng) mask = 1 << ENG; if (e.d >= 0) fights.push([e.d, true, e.res]); }
        else if (e.d === i) fights.push([e.a, false, e.res]);
      }
      for (const e of obs.log) if (e.si.includes(C.own[i]) && obs.types[i] === FLAG) mask = 1; // 已亮的军旗
      out.push({ id: i, mask, fights, w: Array.from(J.PRIOR[i % PER], Math.exp) });
    }
    return out;
  }

  // 根节点附加项：来回踱步扣分、工兵拐弯暴露身份扣分、临近判和时的取舍
  function rootBias(obs, me, moves, P, know) {
    const own = obs.log.filter(e => e.p === me).slice(-12);
    let lastHit = -1;
    obs.log.forEach((e, i) => { if (e.d >= 0) lastHit = i; });
    const since = obs.log.length - 1 - lastHit;
    return moves.map(m => {
      let b = 0;
      if (know && !know.moved[m.id] && m.id % PER >= 15) b -= P.stay; // 布阵位 15 起为后两排
      if (m.cap) {
        if (know && obs.types[m.foe] < 0) b += P.info * Math.min(1, (J.POP[know.mask[m.foe]] - 1) / 5);
        if (know && !know.kills[m.id]) b -= P.show * P.val[obs.types[m.id]] / 100; // 强子一出手就露了身份
        return b;
      }
      own.forEach((e, i) => {
        const age = own.length - i;
        if (e.a === m.id && e.from === m.to && e.res === 0) b -= age <= 2 ? 6 : 4 / Math.sqrt(age);
      });
      if (since > 24) b *= 1.5;
      return b;
    });
  }
  const gauss = rng => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(6.283185 * rng());

  // 越接近判和，不碰子的走法越趋向「和」：占优的一方该主动碰子，落后的一方可以拖
  const calmFactor = obs => 1 - Math.min(1, obs.quiet / obs.limit) ** 3 * 0.9;
  function finish(obs, C, moves, score, rng, noise) {
    const keep = calmFactor(obs);
    let best = -1, bv = -Infinity;
    for (let i = 0; i < moves.length; i++) {
      let v = score[i];
      if (!moves[i].cap) v *= keep;
      if (noise) v += gauss(rng) * noise;
      if (v > bv) { bv = v; best = i; }
    }
    const m = moves[best];
    return { id: m.id, from: C.pos[m.id], to: m.to, score: bv };
  }
  function rootMoves(C, obs) {
    const n = C.gen(obs.me, 2, C.L[0], C.S[0]), out = [];
    for (let i = 0; i < n; i++) { const m = C.L[0][i]; out.push({ id: m >> 8, to: m & 255, foe: C.at[m & 255], cap: C.at[m & 255] >= 0 }); }
    return out;
  }

  function thinkDark(obs, cfg, rng, t0) {
    const C = core(obs.np), me = obs.me, T = C.team[me], sg = T ? -1 : 1, NP = C.NP;
    const theta = cfg.theta || 0, P = paramsOf(obs.np, true, cfg.params);
    const know = deduce(obs, { smart: cfg.smart });
    const sampler = new Sampler(obs, know, rng, cfg.prior);
    C.setParams(P);
    C.setPosition(obs); C.setBelief(false);
    // 边缘分布：每个暗子是各兵种的概率
    const K = cfg.belief ? 80 : 20, marg = new Float64Array(NP * 12);
    for (let k = 0; k < K; k++) { const q = sampler.next(); for (let i = 0; i < NP; i++) marg[i * 12 + q[i]] += 1 / K; }
    C.buildDist(Float32Array.from({ length: NP }, (_, i) => marg[i * 12] + marg[i * 12 + 1]));
    C.setTypes(sampler.type);
    const moves = rootMoves(C, obs), acc = new Float64Array(moves.length);
    if (moves.length === 1) return finish(obs, C, moves, acc, rng, 0);
    const pub = cfg.belief ? publicView(obs, C, T) : null;
    const load = (types, salt) => {
      C.setTypes(types); C.buildValues();
      if (pub) {
        foeBeliefs(C, pub, theta);
        for (let i = 0; i < NP; i++) if (C.tm[i] !== T && C.pos[i] >= 0) fillBelief(C, i, marg.subarray(i * 12, i * 12 + 12), theta);
        C.setBelief(true);
      } else C.trueGain();
      C.buildEval(); C.resetEval(salt);
    };
    C.nodes = 0;
    let s = 0;
    const share = cfg.deep ? 0.25 : 1; // 深搜档位先用少量时间筛出候选
    for (; s < cfg.samples; s++) {
      if (s >= 3 && performance.now() - t0 > cfg.ms * share) break;
      load(sampler.next(), s);
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        C.make(m.id, m.to);
        acc[i] += cfg.reply ? C.reply(me, cfg.depth) : C.winner >= 0 ? WINV : sg * C.ev;
        C.unmake();
      }
    }
    const bias = rootBias(obs, me, moves, P, know);
    for (let i = 0; i < acc.length; i++) acc[i] = acc[i] / s + bias[i] * (cfg.smart ? 1 : 0.5);
    const info = { samples: s };
    if (cfg.deep) deepen();
    // 对候选走法逐局面深搜：同一批抽样局面逐层加深，每加深一层淘汰一半落后的候选。
    // 只考察与浅搜最佳相差 margin 以内的走法，并按 mix 的比例保留浅搜评分，免得被少数抽样带偏
    function deepen() {
      const { k, depth, samples: M, from = 3, margin = 8, keep = 3, mix = 0.3 } = cfg.deep;
      const calm = calmFactor(obs), eff = (i, x) => moves[i].cap ? x : x * calm;
      const wide = acc.slice(), first = i => eff(i, wide[i]), order = moves.map((_, i) => i).sort((a, b) => first(b) - first(a));
      let cand = order.slice(0, k).filter(i => first(i) > first(order[0]) - margin);
      if (cand.length < 2) return;
      const sets = Array.from({ length: M }, () => Int8Array.from(sampler.next()));
      const val = new Map(cand.map(i => [i, new Float64Array(M)])), v = new Map();
      let have = 0; // 已完成首层的局面数
      const late = f => performance.now() - t0 > cfg.ms * f;
      const mean = i => { let x = 0; const a = val.get(i); for (let q = 0; q < have; q++) x += a[q]; return (1 - mix) * (x / have + bias[i]) + mix * wide[i]; };
      C.clearTT(); C.setStop(t0 + cfg.ms * 1.25); // 上一步留下的置换表是按旧估值算的，不能沿用
      search: for (let d = from; d <= depth; d++) {
        for (let q = 0; q < (d === from ? M : have); q++) {
          if (late(1) && have >= 2) break search;
          load(sets[q], 1000 + q);
          for (const i of cand) {
            const m = moves[i];
            C.make(m.id, m.to);
            v.set(i, C.winner >= 0 ? (C.winner === T ? WINV : -WINV)
              : C.team[C.turn] === T ? C.ab(d - 1, -1e9, 1e9) : -C.ab(d - 1, -1e9, 1e9));
            C.unmake();
            if (C.aborted) break search;
          }
          for (const i of cand) val.get(i)[q] = v.get(i);
          if (d === from) have++;
          info.deepN = q + 1;
        }
        info.depth = d;
        cand.sort((a, b) => eff(b, mean(b)) - eff(a, mean(a)));
        cand = cand.slice(0, Math.max(keep, Math.ceil(cand.length / 2)));
      }
      if (!have) return;
      const final = cand.map(mean);
      acc.fill(-1e8);
      cand.forEach((i, j) => { acc[i] = final[j]; });
    }
    C.setBelief(false);
    const r = finish(obs, C, moves, acc, rng, cfg.noise);
    r.nodes = C.nodes;
    return Object.assign(r, info);
  }

  function thinkOpen(obs, cfg, rng, t0) {
    const C = core(obs.np), me = obs.me, T = C.team[me], P = paramsOf(obs.np, false, cfg.params);
    C.setParams(P);
    C.setPosition(obs); C.setTypes(obs.types.map(t => t < 0 ? PAI : t));
    C.buildDist(obs.types.map(t => t >= 0 && t < 2 ? 1 : 0));
    C.setBelief(false); C.buildValues(); C.trueGain(); C.buildEval(); C.resetEval(); C.clearTT();
    let moves = rootMoves(C, obs);
    const bias = rootBias(obs, me, moves, P, null);
    moves.forEach((m, i) => { m.b = bias[i]; m.v = 0; });
    C.nodes = 0; C.setStop(t0 + cfg.ms);
    let done = 0;
    const exact = cfg.openNoise > 0 || obs.quiet > obs.limit / 2; // 加噪声或临近判和时要比较各走法的真实分值，不能只求上界
    for (let d = 1; d <= cfg.openDepth; d++) {
      let alpha = -1e9;
      const vals = moves.map(() => -1e9);
      let i = 0;
      for (; i < moves.length; i++) {
        const m = moves[i];
        C.make(m.id, m.to);
        const same = C.team[C.turn] === T || C.winner >= 0;
        const call = (a, b) => C.winner >= 0 ? (C.winner === T ? WINV : -WINV) : same ? C.ab(d - 1, a - m.b, b - m.b) : -C.ab(d - 1, -(b - m.b), -(a - m.b));
        let v;
        if (exact || i === 0) v = call(-1e9, 1e9);
        else { v = call(alpha, alpha + 0.01); if (v + m.b > alpha && !C.aborted) v = call(alpha, 1e9); }
        C.unmake();
        if (C.aborted) break;
        vals[i] = v + m.b;
        if (vals[i] > alpha) alpha = vals[i];
      }
      if (i === 0) break;
      // 未搜完的一层：只采纳已搜部分（首着是上一层最佳，因此安全）
      for (let j = 0; j < moves.length; j++) moves[j].v = j < i ? vals[j] : -1e9;
      moves.sort((a, b) => b.v - a.v);
      if (C.aborted) break;
      done = d;
      if (moves[0].v > WINV / 2 || performance.now() - t0 > cfg.ms * 0.55) break;
    }
    const r = finish(obs, C, moves, moves.map(m => m.v), rng, cfg.openNoise);
    r.depth = done; r.nodes = C.nodes;
    return r;
  }

  // 入口：level 1–4，scale 可整体缩放思考时间
  function think(obs, level, seed, scale = 1) {
    const cfg = typeof level === 'object' ? level : LEVELS[level], t0 = performance.now();
    const c = scale === 1 ? cfg : { ...cfg, ms: cfg.ms * scale };
    const rng = makeRng(seed);
    const know = obs.types.some((t, i) => t < 0 && obs.pos[i] >= 0);
    const r = (know ? thinkDark : thinkOpen)(obs, c, rng, t0);
    r.ms = performance.now() - t0;
    return r;
  }

  root.JQ = Object.assign(J, { BASE, PARAMS, paramsOf, LEVELS, makeCore, core, WINV, think });
})(typeof globalThis !== 'undefined' ? globalThis : self);
