{
  'use strict';
  const J = JQ, { PER, NAMES, CHARS, COUNTS, SLOTS, WIN, LOSE, BOTH, FLAG, MINE, BOMB, ENG, SI } = J;
  const $ = id => document.getElementById(id);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const calm = matchMedia('(prefers-reduced-motion:reduce)');

  // ================================================================ 本机存档（浏览器禁用存储时照常可玩）
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem('siguo.' + k)); return v === null ? d : v; } catch { return d; } },
    set(k, v) { try { if (v === null) localStorage.removeItem('siguo.' + k); else localStorage.setItem('siguo.' + k, JSON.stringify(v)); } catch { /* 忽略 */ } },
  };
  const cfg = Object.assign({ np: 4, vis: 'dark', foe: 2, ally: 2, speed: 1, infer: 1, sound: 1, lay: null, mine: null }, store.get('cfg', {}));
  if (J.layoutError(cfg.lay)) cfg.lay = J.FORMATIONS[0].types.slice();
  if (cfg.mine && J.layoutError(cfg.mine)) cfg.mine = null;
  const saveCfg = () => store.set('cfg', cfg);

  // ================================================================ 状态
  let phase = 'setup';            // setup 布阵 / play 对局 / over 终局与复盘
  let game = null, G = null;      // 当前对局；G 为开局信息 {np,vis,foe,ally,lays,seed}
  let moves = [], events = [], marks = {};
  let sel = -1, targets = new Map(), busy = false, req = 0, watching = false, last = null;
  const COLOR = ['红方', '蓝方', '黄方', '绿方'];
  const np = () => G ? G.np : cfg.np;
  const mate = p => J.getBoard(np()).team(p) === 0;
  const who = p => p === 0 ? '我方' : np() === 4 && mate(p) ? '盟友' : COLOR[p];

  // ================================================================ 棋盘
  const GEO = {
    4: { w: 680, h: 680, pad: 15, cw: 40, ch: 40, tw: 36, th: 28, X: n => n.x * 40 + 20, Y: n => n.y * 40 + 20 },
    2: { w: 340, h: 568, pad: 15, cw: 68, ch: 44, tw: 57, th: 36, X: n => n.x * 68 + 34, Y: n => n.y * 44 + 22 + (n.y > 5 ? 40 : 0) },
  };
  let B, geo, cam, camFull;
  const nx = n => geo.X(B.nodes[n]), ny = n => geo.Y(B.nodes[n]);
  const isArc = (a, b) => { const m = B.nodes[a], n = B.nodes[b]; return B.np === 4 && m.p >= 0 && n.p >= 0 && m.p !== n.p; };
  const arcCtl = (a, b) => { // 弯轨的控制点取靠近中央的那个直角顶点
    const A = [nx(a), ny(b)], C = [nx(b), ny(a)], d = q => Math.hypot(q[0] - 340, q[1] - 340);
    return d(A) < d(C) ? A : C;
  };
  function pathD(nodes) {
    let d = `M${nx(nodes[0])} ${ny(nodes[0])}`;
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1], b = nodes[i];
      if (isArc(a, b)) { const c = arcCtl(a, b); d += `Q${c[0]} ${c[1]} ${nx(b)} ${ny(b)}`; } else d += `L${nx(b)} ${ny(b)}`;
    }
    return d;
  }

  function drawLand() {
    B = J.getBoard(np()); geo = GEO[B.np];
    const four = B.np === 4, { w, h, pad } = geo, o = [];
    // 搪瓷盘：四人为十字形，双人为长方形
    const a = 240 - 11, b = 440 + 11, lo = -8, hi = 688, r = 20, q = 14;
    const plate = four
      ? `M${a + r} ${lo}H${b - r}Q${b} ${lo} ${b} ${lo + r}V${a - q}Q${b} ${a} ${b + q} ${a}H${hi - r}Q${hi} ${a} ${hi} ${a + r}V${b - r}Q${hi} ${b} ${hi - r} ${b}H${b + q}Q${b} ${b} ${b} ${b + q}V${hi - r}Q${b} ${hi} ${b - r} ${hi}H${a + r}Q${a} ${hi} ${a} ${hi - r}V${b + q}Q${a} ${b} ${a - q} ${b}H${lo + r}Q${lo} ${b} ${lo} ${b - r}V${a + r}Q${lo} ${a} ${lo + r} ${a}H${a - q}Q${a} ${a} ${a} ${a - q}V${lo + r}Q${a} ${lo} ${a + r} ${lo}Z`
      : `M14 -8H${w - 14}Q${w + 8} -8 ${w + 8} 14V${h - 14}Q${w + 8} ${h + 8} ${w - 14} ${h + 8}H14Q-8 ${h + 8} -8 ${h - 14}V14Q-8 -8 14 -8Z`;
    o.push(`<path class="plate0" d="${plate}" transform="translate(0 9)" stroke="var(--sh)" stroke-width="9"/><path class="plate" d="${plate}"/><path class="plate2" d="${plate}"/>`);
    // 各方领地
    for (let p = 0; p < B.np; p++) {
      const ns = B.nodes.filter(n => n.p === p), xs = ns.map(n => geo.X(n)), ys = ns.map(n => geo.Y(n));
      const x0 = Math.min(...xs) - geo.cw / 2 + 1, y0 = Math.min(...ys) - geo.ch / 2 + 1;
      o.push(`<rect x="${x0}" y="${y0}" width="${Math.max(...xs) - Math.min(...xs) + geo.cw - 2}" height="${Math.max(...ys) - Math.min(...ys) + geo.ch - 2}" rx="11" fill="var(--t${p})"/>`);
    }
    if (four) o.push('<rect x="241" y="241" width="198" height="198" rx="11" fill="var(--mid)"/>');
    else { // 山界
      const hill = (x, y) => `<g transform="translate(${x} ${y})"><path d="M-31 15L-9 -13L3 2L11 -7L31 15Z" fill="var(--canvas)"/><path d="M-9 -13L3 2L-3 15H-12L-5 2ZM11 -7L31 15H16L8 4Z" fill="var(--canvas2)"/></g>`;
      o.push(hill(102, 284), hill(238, 284));
    }
    // 公路
    let road = '';
    for (let n = 0; n < B.N; n++) for (const m of B.road[n]) if (m > n) road += `M${nx(n)} ${ny(n)}L${nx(m)} ${ny(m)}`;
    o.push(`<path class="road" d="${road}"/>`);
    // 铁路
    let rail = '';
    for (const t of B.tracks) {
      const k = t.findIndex((n, i) => i && isArc(t[i - 1], n));
      if (k > 0) rail += pathD([t[k - 1], t[k]]);
      else rail += `M${nx(t[0])} ${ny(t[0])}L${nx(t[t.length - 1])} ${ny(t[t.length - 1])}`;
    }
    o.push(`<path class="r1" d="${rail}"/><path class="r2" d="${rail}"/>`);
    // 兵站、行营、大本营
    const sw = four ? 27 : 46, sh = four ? 19 : 26;
    for (const n of B.nodes) {
      const x = geo.X(n), y = geo.Y(n);
      if (n.camp) o.push(`<circle class="cmp" cx="${x}" cy="${y}" r="${four ? 15.5 : 18}"/><circle class="cmp2" cx="${x}" cy="${y}" r="${four ? 12.6 : 15}"/><text class="cmt" x="${x}" y="${y + 5.4}">营</text>`);
      else if (n.hq) {
        const u = sw / 2 + 2, v = sh / 2 + 3;
        o.push(`<path class="hq" stroke="var(--c${n.p})" d="M${x - u} ${y + v}V${y - 1}Q${x - u} ${y - v} ${x} ${y - v}Q${x + u} ${y - v} ${x + u} ${y - 1}V${y + v}Z"/><path d="M${x - 4} ${y + 8}V${y - 7}L${x + 7} ${y - 3.5}L${x - 4} ${y}" fill="var(--c${n.p})" stroke="var(--c${n.p})" stroke-width="1.8" stroke-linejoin="round"/>`);
      } else o.push(`<rect class="stn" x="${x - sw / 2}" y="${y - sh / 2}" width="${sw}" height="${sh}" rx="3.5"/>`);
    }
    $('land').innerHTML = o.join('');
    $('board').className = 'b' + B.np;
    camFull = { x: -pad, y: -pad, w: w + pad * 2, h: h + pad * 2 };
    $('board').style.setProperty('--ar', camFull.w / camFull.h);
    $('under').innerHTML = $('over').innerHTML = '';
    buildMen();
  }

  // ---- 镜头：布阵时推近我方阵地，开战后拉开；手机上可放大拖动
  const svg = $('svg');
  function setCam(c) {
    cam = c;
    svg.setAttribute('viewBox', `${c.x.toFixed(2)} ${c.y.toFixed(2)} ${c.w.toFixed(2)} ${c.h.toFixed(2)}`);
    const s = svg.clientWidth / c.w || 1;
    svg.classList.toggle('mini', geo.tw * s < 33);
  }
  const homeCam = () => np() === 4 ? { x: 198, y: 408, w: 284, h: 284 } : camFull; // 前线上方留出放提示的位置
  function moveCam(to, ms = 650) {
    if (calm.matches || !cam || !ms) { setCam(to); return Promise.resolve(); }
    const from = cam;
    return tween(ms, t => { const k = 1 - Math.pow(1 - t, 3); setCam({ x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, w: from.w + (to.w - from.w) * k, h: from.h + (to.h - from.h) * k }); });
  }
  function clampCam(c) {
    const f = camFull;
    c.w = Math.max(f.w / 3.2, Math.min(f.w, c.w)); c.h = c.w * f.h / f.w;
    c.x = Math.max(f.x, Math.min(f.x + f.w - c.w, c.x)); c.y = Math.max(f.y, Math.min(f.y + f.h - c.h, c.y));
    return c;
  }
  function zoomed(on) { $('board').classList.toggle('zoomed', on); $('zoom').setAttribute('aria-pressed', on); }
  $('zoom').onclick = () => {
    const on = !$('board').classList.contains('zoomed');
    zoomed(on); hideInfo();
    const f = camFull;
    moveCam(on ? clampCam({ x: f.x + f.w * 0.24, y: f.y + f.h * 0.48, w: f.w * 0.52, h: 1 }) : f, 300);
  };
  new ResizeObserver(() => { if (cam) setCam(cam); }).observe(svg);

  function tween(ms, step) {
    return new Promise(done => {
      if (document.hidden || calm.matches) { step(1); done(); return; }
      const t0 = performance.now();
      const tick = now => { const t = Math.min(1, Math.max(0, (now - t0) / ms)); step(t); if (t < 1) requestAnimationFrame(tick); else done(); };
      requestAnimationFrame(tick);
    });
  }

  // ================================================================ 棋子
  const NS = 'http://www.w3.org/2000/svg';
  let men = [];
  function buildMen() {
    const four = B.np === 4, { tw, th } = geo, x = -tw / 2, y = -th / 2 - 1;
    const f2 = four ? 22 : 30, f1 = four ? 27 : 32;
    $('men').textContent = '';
    men = [];
    for (let id = 0; id < B.np * PER; id++) {
      const p = (id / PER) | 0, el = document.createElementNS(NS, 'g');
      el.setAttribute('class', `man c${p}`);
      el.innerHTML = `<rect class="sd" x="${x + 1}" y="${y + 4}" width="${tw}" height="${th + 1}" rx="6"/><g class="lift">
<rect x="${x}" y="${y}" width="${tw}" height="${th + 2}" rx="6" fill="var(--d${p})"/><rect x="${x}" y="${y}" width="${tw}" height="${th - 2}" rx="6" fill="var(--c${p})"/>
<path d="M${x + 5} ${y + 1.5}H${-x - 5}" stroke="var(--l${p})" stroke-width="1.8" stroke-linecap="round"/>
<rect class="fr" x="${x + 3.4}" y="${y + 3.6}" width="${tw - 6.8}" height="${th - 9}" rx="3.4" stroke="var(--k${p})"/>
<text class="t2" y="${y + th / 2 - 1 + f2 * 0.36}" font-size="${f2}" fill="var(--k${p})"></text><text class="t1" y="${y + th / 2 - 1 + f1 * 0.36}" font-size="${f1}" fill="var(--k${p})"></text>
<circle class="mv" cx="${-x - 5.2}" cy="${y + 5.6}" r="2.5" fill="var(--k${p})"/></g>`;
      $('men').append(el);
      men.push({ el, t1: el.querySelector('.t1'), t2: el.querySelector('.t2'), key: '' });
    }
  }
  function put(id, x, y) { men[id].el.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`); }
  // type ≥ 0 亮面；否则背面，label 为推断或手动标记
  function face(id, type, label, moved, guess) {
    const m = men[id], key = [type, label, moved, guess].join();
    if (m.key === key) return;
    m.key = key;
    const c = m.el.classList, up = type >= 0;
    c.toggle('up', up); c.toggle('dn', !up); c.toggle('moved', !!moved); c.toggle('guess', !!guess);
    m.t2.textContent = up ? NAMES[type] : label || '';
    m.t1.textContent = up ? CHARS[type] : label || '';
    const four = B.np === 4, long = !up && label && label.length > 1;
    m.t1.setAttribute('font-size', long ? (four ? 19 : 25) : four ? 27 : 32);
    m.t2.setAttribute('font-size', up ? (four ? 22 : 30) : four ? 19 : 25);
  }

  // ================================================================ 推断标记
  let know = null, odds = null;
  const view = () => game.observe(0);
  function tagOf(mask) { // 把可能兵种压缩成一两个字
    const has = t => mask >> t & 1;
    const list = []; for (let t = 0; t < 12; t++) if (has(t)) list.push(t);
    if (list.length === 1) return CHARS[list[0]];
    const rank = list.filter(t => t >= ENG);
    if (!rank.length) return list.length === 2 && has(MINE) && has(BOMB) ? '雷炸' : '';
    const lo = rank[0], hi = rank[rank.length - 1];
    if (has(MINE) && !has(BOMB) && lo > ENG) return '雷?';
    if (has(BOMB)) return lo === hi ? CHARS[lo] + '炸' : '';
    if (lo === hi) return CHARS[lo];
    if (hi === SI && lo > ENG) return '≥' + CHARS[lo];
    if (hi < SI) return '≤' + CHARS[hi];
    return '';
  }
  function computeOdds() {
    if (odds) return odds;
    const o = view(), k = know || J.deduce(o), s = new J.Sampler(o, k, J.makeRng(G.seed + o.ply)), M = 240;
    const a = new Float64Array(o.types.length * 12);
    for (let i = 0; i < M; i++) { const t = s.next(); for (let j = 0; j < t.length; j++) a[j * 12 + t[j]] += 1 / M; }
    return (odds = a);
  }

  // ================================================================ 同步画面
  function sync() {
    if (phase === 'setup') {
      men.forEach((m, id) => {
        m.el.style.display = id < PER ? '' : 'none';
        if (id < PER) { face(id, cfg.lay[id], '', false); put(id, nx(B.home(0, id)), ny(B.home(0, id))); }
      });
      return;
    }
    const all = phase === 'over' || watching, o = all ? null : view();
    know = all ? null : J.deduce(o); odds = null;
    const moved = know && know.moved;
    for (let id = 0; id < game.n; id++) {
      const n = game.pos[id], m = men[id];
      m.el.style.display = n < 0 ? 'none' : '';
      if (n < 0) continue;
      const t = all ? game.type[id] : o.types[id];
      let label = '', guess = false;
      if (t < 0) {
        if (marks[id] !== undefined) label = CHARS[marks[id]];
        else if (cfg.infer && (know.kills[id] || know.attacks[id] || know.mask[id] === 1 << ENG)) { label = tagOf(know.mask[id]); guess = true; }
      }
      face(id, t, label, moved && moved[id], guess);
      put(id, nx(n), ny(n));
    }
    drawMarks();
    seats(); forces();
  }

  const mouse = matchMedia('(hover:hover) and (pointer:fine)');
  function tip() { $('tip').textContent = sel >= 0 ? '再点一枚没变淡的棋子，和它互换' : mouse.matches ? '自己布阵：点两枚棋子互换，也可以直接拖' : '自己布阵：点两枚棋子互换位置'; }
  function drawMarks() { // 上一步轨迹、选中与落点
    let u = '', v = '';
    if (phase === 'setup') tip();
    if (hinted) news(); // 提示的虚线随重画消失，文字一起收起
    if (last && phase !== 'setup') {
      const c = `var(--c${last.p})`, z = last.path[last.path.length - 1], f = last.path[0], r = geo.th / 2 + 3;
      u += `<path class="trail" d="${pathD(last.path)}" stroke="${c}"/><circle cx="${nx(f)}" cy="${ny(f)}" r="5" fill="${c}"/>`;
      u += `<rect class="spot" x="${nx(z) - geo.tw / 2 - 3.500}" y="${ny(z) - r}" width="${geo.tw + 7}" height="${r * 2 + 2}" rx="8.500" stroke="${c}"/>`;
    }
    if (sel >= 0) {
      const r = (n, cls) => `<rect class="${cls}" x="${nx(n) - geo.tw / 2 - 2.500}" y="${ny(n) - geo.th / 2 - 3.500}" width="${geo.tw + 5}" height="${geo.th + 6}" rx="8"/>`;
      if (phase === 'setup') v += `<g transform="translate(0 -4)">${r(B.home(0, sel), 'ring')}</g>`; // 不能互换的棋子会变淡
      else {
        v += `<g transform="translate(0 -4)">${r(game.pos[sel], 'ring')}</g>`;
        for (const n of targets.keys()) v += game.at[n] >= 0 ? r(n, 'hit') : `<circle class="aim" cx="${nx(n)}" cy="${ny(n)}" r="${B.np === 4 ? 6.500 : 8}"/>`;
      }
    }
    $('under').innerHTML = u; $('over').innerHTML = v;
    men.forEach((m, id) => {
      m.el.classList.toggle('sel', id === sel);
      m.el.classList.toggle('dim', phase === 'setup' && sel >= 0 && id !== sel && id < PER && !targets.has(id));
    });
  }

  function seats() {
    const four = np() === 4, box = $(four ? 'seats' : 'seats2');
    $(four ? 'seats2' : 'seats').textContent = '';
    if (phase === 'setup') { box.textContent = ''; return; }
    const out = [];
    for (const p of four ? [0, 1, 2, 3] : [1, 0]) {
      let left = 0, siDead = false; // 司令阵亡是公开信息
      for (let id = p * PER; id < p * PER + PER; id++) if (game.pos[id] >= 0) left++; else if (game.type[id] === SI) siDead = true;
      const act = phase === 'play' && game.turn === p && !game.over, role = p === 0 ? '你' : mate(p) ? '盟友' : '对手';
      out.push(`<div class="seat s${p}${act ? ' act' : ''}${game.alive[p] ? '' : ' out'}" style="--dot:var(--c${p})"><b>${COLOR[p]} ${role}</b><span class="n">${game.alive[p] ? `余 ${left} 子${siDead ? ' 司令已亡' : ''}` : '已出局'}</span><div class="pips">${Array.from({ length: PER }, (_, i) => `<i${i < left ? '' : ' class="x"'}></i>`).join('')}</div></div>`);
    }
    box.innerHTML = out.join('');
  }
  function forces() {
    const n = new Array(12).fill(0);
    for (let id = 0; id < PER; id++) if (game.pos[id] >= 0) n[game.type[id]]++;
    $('force').innerHTML = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map(t => `<i class="${n[t] ? '' : 'dead'}" title="${NAMES[t]} 余 ${n[t]}">${CHARS[t]}<small>${n[t]}</small></i>`).join('');
  }
  function say(a, b, p = 0) {
    $('sayA').textContent = a; $('say').style.setProperty('--dot', `var(--c${p})`);
    if (b !== undefined) $('sayB').textContent = b;
  }
  let hinted = false; // 状态栏第二行正写着提示的说明
  const nearDraw = () => { const n = game.alive.filter(Boolean).length, lim = game.drawLimit() - game.quiet; return lim <= 3 * n ? `再有 ${Math.ceil(lim / n)} 回合不碰子就判和` : ''; };
  function news() { // 状态栏第二行回到平时的内容：临近判和先提醒，否则是最近一次碰子
    hinted = false;
    const types = view().types;
    let t = nearDraw();
    for (let i = events.length - 1; i >= 0 && !t; i--) t = (describe(events[i], types)[0] || [''])[0];
    $('sayB').textContent = t || '点一枚棋子，再点要去的位置';
  }
  let flashT = 0;
  function flash(t, ms = 1700) { const f = $('flash'); f.textContent = t; f.classList.add('on'); clearTimeout(flashT); flashT = setTimeout(() => f.classList.remove('on'), ms); }

  // ================================================================ 战报
  function describe(e, types) { // 返回 [文字, 是否要事]
    const nm = id => { const p = (id / PER) | 0; return who(p) + (types[id] >= 0 ? NAMES[types[id]] : '一子'); };
    const out = [];
    if (e.res) {
      const a = nm(e.a), d = nm(e.d);
      if (e.flag >= 0) out.push([`${a} 扛下 ${who(e.flag)}军旗`, true]);
      else out.push([e.res === WIN ? `${a} 吃掉 ${d}` : e.res === LOSE ? `${a} 碰 ${d}，阵亡` : `${a} 与 ${d} 同归于尽`, false]);
    }
    for (const p of e.si) out.push([`${who(p)}司令阵亡，军旗亮出`, true]);
    for (const o of e.out) out.push([o.why === 'flag' ? `${who(o.p)}全军出局` : `${who(o.p)}无子可动，出局`, true]);
    return out;
  }
  function addLog(e, i) {
    const lines = describe(e, phase === 'over' ? game.type : view().types), box = $('log');
    for (const [t, key] of lines) {
      const li = document.createElement('li'), b = document.createElement('button'), n = document.createElement('em'), s = document.createElement('span');
      n.textContent = i + 1; s.textContent = t; if (key) s.className = 'key';
      b.append(n, s); b.onclick = () => { if (phase === 'over') { stopPlay(); show(i + 1); } ping(e.to); }; li.append(b); box.prepend(li);
    }
    if (lines.length) { const q = box.querySelector('.empty'); if (q) q.remove(); }
    return lines;
  }
  function ping(n) { const c = document.createElementNS(NS, 'circle'); c.setAttribute('class', 'ring'); c.setAttribute('cx', nx(n)); c.setAttribute('cy', ny(n)); $('over').append(c); tween(900, t => { c.setAttribute('r', 46 - 26 * Math.min(1, t * 2)); c.style.opacity = t < 0.6 ? 1 : (1 - t) / 0.4; }).then(() => c.remove()); }

  // ================================================================ 音效
  let ac = null;
  function snd(kind) {
    if (!cfg.sound) return;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === 'suspended') ac.resume();
      const t = ac.currentTime;
      const tone = (f0, f1, at, len, vol, type = 'sine') => { const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t + at); o.frequency.exponentialRampToValueAtTime(f1, t + at + len); g.gain.setValueAtTime(vol, t + at); g.gain.exponentialRampToValueAtTime(0.001, t + at + len); o.connect(g).connect(ac.destination); o.start(t + at); o.stop(t + at + len); };
      const noise = (at, len, vol, freq) => { const n = ac.sampleRate * len, b = ac.createBuffer(1, n, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2; const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = b; f.type = 'lowpass'; f.frequency.value = freq; g.gain.value = vol; s.connect(f).connect(g).connect(ac.destination); s.start(t + at); };
      if (kind === 'move') { tone(1500, 620, 0, 0.05, 0.12, 'triangle'); noise(0, 0.03, 0.12, 3500); }
      if (kind === 'pick') tone(760, 980, 0, 0.05, 0.05, 'triangle');
      if (kind === 'win') { noise(0, 0.12, 0.3, 1800); tone(330, 160, 0, 0.14, 0.16, 'triangle'); }
      if (kind === 'lose') { noise(0, 0.1, 0.22, 900); tone(210, 90, 0, 0.2, 0.16, 'triangle'); }
      if (kind === 'both') { noise(0, 0.42, 0.5, 700); tone(120, 38, 0, 0.4, 0.3); }
      if (kind === 'flag') [523, 659, 784, 1047].forEach((f, i) => tone(f, f, i * 0.12, 0.22, 0.12, 'square'));
      if (kind === 'down') [392, 330, 262].forEach((f, i) => tone(f, f * 0.97, i * 0.17, 0.28, 0.12, 'triangle'));
    } catch { /* 无音频设备 */ }
  }

  // ================================================================ 动画
  const PACE = [{ gap: 1000, k: 1.35 }, { gap: 520, k: 1 }, { gap: 90, k: 0.5 }];
  const pace = () => watching ? PACE[2] : PACE[cfg.speed];
  function polyline(path) {
    const pts = [[nx(path[0]), ny(path[0])]];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      if (isArc(a, b)) { const c = arcCtl(a, b), A = pts[pts.length - 1]; for (let t = 1; t <= 6; t++) { const u = t / 6, v = 1 - u; pts.push([v * v * A[0] + 2 * u * v * c[0] + u * u * nx(b), v * v * A[1] + 2 * u * v * c[1] + u * u * ny(b)]); } }
      else pts.push([nx(b), ny(b)]);
    }
    const len = [0];
    for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, len, total: len[len.length - 1] };
  }
  async function slide(id, path) {
    const L = polyline(path), k = pace().k, my = req;
    $('men').append(men[id].el);
    await tween((170 + Math.min(330, L.total * 0.75)) * k, t => {
      if (my !== req) return; // 播放途中点了悔棋：别再挪这枚棋子
      const e = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t), d = e * L.total;
      let i = 1; while (i < L.len.length - 1 && L.len[i] < d) i++;
      const f = (d - L.len[i - 1]) / (L.len[i] - L.len[i - 1] || 1);
      put(id, L.pts[i - 1][0] + (L.pts[i][0] - L.pts[i - 1][0]) * f, L.pts[i - 1][1] + (L.pts[i][1] - L.pts[i - 1][1]) * f);
    });
  }
  function boom(n, big, p) {
    const g = document.createElementNS(NS, 'g'), x = nx(n), y = ny(n), R = big ? 40 : 25;
    g.innerHTML = `<circle class="boom" cx="${x}" cy="${y}" r="6" stroke="${big ? '#f2b705' : `var(--c${p})`}"/>` + Array.from({ length: big ? 9 : 6 }, (_, i) => { const a = i * 6.283 / (big ? 9 : 6) + 0.4; return `<path d="M0 -3L2.500 3H-2.500Z" data-a="${a}" fill="${i % 2 ? '#2b2b26' : big ? '#e2540f' : `var(--l${p})`}"/>`; }).join('');
    $('over').append(g);
    const c = g.firstChild, sh = [...g.querySelectorAll('path')];
    tween((big ? 520 : 340) * pace().k, t => {
      const e = 1 - (1 - t) * (1 - t);
      c.setAttribute('r', 6 + R * e); g.style.opacity = 1 - t * t;
      sh.forEach(s => s.setAttribute('transform', `translate(${x + Math.cos(+s.dataset.a) * R * 1.15 * e} ${y + Math.sin(+s.dataset.a) * R * 1.15 * e}) rotate(${t * 300})`));
    }).then(() => g.remove());
  }

  // ================================================================ AI（后台线程；不支持时退回主线程）
  const pending = new Map();
  let worker = null, askId = 0;
  function startWorker() {
    const src = ['s-engine', 's-infer', 's-ai'].map(i => $(i).textContent).join('\n') +
      '\nonmessage=e=>{const{id,obs,level,seed,scale}=e.data;try{postMessage({id,r:JQ.think(obs,level,seed,scale)})}catch(x){postMessage({id,err:String(x&&x.stack||x)})}};';
    try {
      worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      worker.onmessage = e => { const q = pending.get(e.data.id); if (!q) return; pending.delete(e.data.id); if (e.data.err) { console.error(e.data.err); q.local(); } else q.done(e.data.r); };
      worker.onerror = () => { worker = null; for (const q of pending.values()) q.local(); pending.clear(); };
    } catch { worker = null; }
  }
  function ask(obs, level) {
    return new Promise(done => {
      const id = ++askId, seed = (G.seed + obs.ply * 7919 + obs.me * 31) >>> 0;
      const local = () => setTimeout(() => done(J.think(obs, level, seed, 0.5)), 30);
      if (!worker) return local();
      pending.set(id, { done, local });
      worker.postMessage({ id, obs, level, seed, scale: watching ? 0.3 : 1 });
    });
  }
  startWorker();
  // 上一步的动画还在播，下一家 AI 就在后台开始想，减少等待
  let ahead = null;
  const levelOf = p => mate(p) ? G.ally : G.foe;
  function prefetch() { ahead = worker && !game.over && game.turn !== 0 && game.alive[0] ? { ply: game.ply, run: ask(game.observe(game.turn), levelOf(game.turn)) } : null; }

  // ================================================================ 对局流程
  function begin() {
    const rng = J.makeRng((Math.random() * 4294967296) >>> 0), lays = [cfg.lay.slice()];
    for (let p = 1; p < cfg.np; p++) {
      const lv = J.getBoard(cfg.np).team(p) === 0 ? cfg.ally : cfg.foe;
      lays.push(lv === 1 ? J.randomLayout(rng) : J.makeLayout(rng, lv > 2));
    }
    G = { np: cfg.np, vis: cfg.np === 2 && cfg.vis === 'ally' ? 'dark' : cfg.vis, foe: cfg.foe, ally: cfg.ally, lays, seed: (rng() * 1e9) | 0 };
    load([], {});
    men.forEach((m, id) => { if (id >= PER && !calm.matches) m.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: 260 + (id % PER) * 14, fill: 'backwards' }); });
    moveCam(camFull, 750);
    snd('flag'); turn();
  }
  // 由开局信息与着法序列重建对局（悔棋、续局共用）
  function load(ms, mk) {
    req++; pending.clear(); ahead = null;
    phase = 'play'; watching = false; busy = false; sel = -1; targets.clear(); last = null;
    marks = mk; moves = []; events = [];
    $('log').innerHTML = '<li class="empty">还没有碰子。</li>';
    game = new J.Game({ np: G.np, vis: G.vis, layouts: G.lays, first: 0 });
    if (B.np !== G.np) drawLand();
    for (const [a, b] of ms) { const e = game.play(a, b); moves.push([a, b]); events.push(e); addLog(e, moves.length - 1); last = e; }
    watching = !game.alive[0] && !game.over; // 我方已出局的存档，接着观战
    layout(); sync(); news(); scrollTo(0, 0);
  }
  function layout() { // 切换各阶段显示哪些区块
    const s = phase === 'setup';
    $('app').className = phase + (np() === 4 ? ' four' : '');
    $('board').classList.toggle('setup', s && np() === 4);
    $('set').hidden = !s; $('say').hidden = s; $('play').hidden = s; $('play').style.display = s ? 'none' : 'contents';
    $('acts').hidden = phase !== 'play'; $('replay').hidden = phase !== 'over'; $('forceBox').hidden = phase !== 'play';
    hideInfo(); tip();
  }
  const persist = () => store.set('game', phase === 'play' && moves.length && !game.over ? { G, moves, marks } : null);

  async function turn() {
    if (phase !== 'play') return;
    if (game.over) return finish();
    seats();
    const p = game.turn;
    if (p === 0) {
      busy = false; say('轮到你走', undefined, 0);
      if (nearDraw()) news();
      buttons(); return;
    }
    busy = true; buttons();
    say(`${who(p)}思考中`, undefined, p);
    const my = ++req, t0 = performance.now();
    const r = await (ahead && ahead.ply === game.ply ? ahead.run : ask(game.observe(p), levelOf(p)));
    const rest = pace().gap - (performance.now() - t0);
    if (rest > 0) await wait(rest);
    if (my !== req || phase !== 'play') return;
    await act(r.from, r.to, my);
  }
  async function act(from, to, my) {
    busy = true; sel = -1; targets.clear(); hideInfo(); news();
    const id = game.at[from], foe = game.at[to], e = game.play(from, to);
    moves.push([from, to]); events.push(e); last = null; drawMarks(); $('over').innerHTML = '';
    persist(); buttons(); prefetch();
    await slide(id, e.path);
    if (my !== req) return;
    if (e.res) {
      const big = e.res === BOTH;
      snd(e.res === BOTH ? 'both' : (e.res === WIN) === mate(e.p) ? 'win' : 'lose');
      boom(to, big, e.res === WIN ? (foe / PER) | 0 : e.p);
    } else snd('move');
    last = e; sync();
    const lines = addLog(e, moves.length - 1), keys = lines.filter(l => l[1]);
    if (lines.length) { $('sayB').textContent = lines[0][0]; $('live').textContent = lines.map(l => l[0]).join('。'); }
    if (keys.length) {
      if (e.flag >= 0 || e.out.length) snd(mate(e.out[0].p) ? 'down' : 'flag');
      flash(keys[keys.length - 1][0]);
      if (!watching) await wait(900);
    }
    if (my !== req) return;
    if (!game.over && !game.alive[0] && !watching && e.out.some(o => o.p === 0)) return fallen();
    turn();
  }
  function commit(to) { const my = ++req; act(game.pos[sel], to, my); }

  function fallen() { // 我方出局，盟友仍在
    ask3('我方出局', '盟友还在战斗。接下来所有棋子会亮开，可以继续看完这一局。', [
      ['看完这局', () => { watching = true; sync(); turn(); }], ['结束', () => finish('resign')]]);
  }
  // ---- 本机战绩：按棋盘、明暗、对手难度分别记 [胜, 负, 和]
  const recKey = c => [c.np, c.vis, c.foe].join('-');
  const recText = c => { const r = store.get('rec', {})[recKey(c)]; return r ? `本机战绩：${r[0]} 胜 ${r[1]} 负${r[2] ? ` ${r[2]} 和` : ''}` : ''; };
  function record(c, k) { const all = store.get('rec', {}), r = all[recKey(c)] || [0, 0, 0]; r[k]++; all[recKey(c)] = r; store.set('rec', all); }

  function finish(why) {
    phase = 'over'; req++; busy = false; sel = -1;
    const o = why ? { winner: 1, why } : game.over;
    game.over = game.over || o;
    persist(); layout(); sync(); prepReplay();
    if (events.some(e => e.res)) { $('log').textContent = ''; events.forEach(addLog); } // 终局后战报写明兵种，点一条跳到那一步
    const win = o.winner === 0, draw = o.winner < 0;
    say(draw ? '和棋' : win ? '你赢了' : '你输了', '所有棋子已亮开，可拖动进度条复盘', 0);
    snd(win ? 'flag' : draw ? 'move' : 'down');
    $('endT').textContent = draw ? '握手言和' : win ? '大获全胜' : '功败垂成';
    const l = events[events.length - 1], lastP = l && l.out.length ? l.out[l.out.length - 1].p : -1;
    $('endP').textContent = why === 'resign' ? '你结束了这一局。' : draw ? `连续 ${J.DRAW_ROUNDS} 回合无人碰子，判和。` : o.why === 'flag' ? `${who(lastP)}军旗被扛，胜负已分。` : `${who(lastP)}无子可动，胜负已分。`;
    if (!why || moves.length >= 6 * np()) record(G, win ? 0 : draw ? 2 : 1); // 刚开局就退出不算输
    const vs = `${np() === 4 ? '四人' : '双人'}${{ dark: '暗棋', ally: '双明', open: np() === 4 ? '全明' : '明棋' }[G.vis]}，对手${J.LEVELS[G.foe].name}`, rec = recText(G);
    $('endR').textContent = rec ? `${vs}。${rec}` : '';
    let left = 0, hits = 0;
    for (let id = 0; id < PER; id++) if (game.pos[id] >= 0) left++;
    for (const e of events) if (e.res && ((e.a < PER && e.res !== LOSE) || (e.d < PER && e.res !== WIN))) hits++;
    $('stat').innerHTML = [[Math.ceil(moves.length / np()), '回合'], [hits, '消灭敌子'], [left, '你的余子']].map(([a, b]) => `<div><b>${a}</b><span>${b}</span></div>`).join('');
    setTimeout(() => { if (phase === 'over' && !$('dEnd').open) $('dEnd').showModal(); }, why ? 0 : 900);
  }
  function toSetup() {
    phase = 'setup'; req++; pending.clear(); ahead = null; game = null; G = null; sel = -1; targets.clear(); last = null; stopPlay();
    persist(); zoomed(false); drawLand(); layout(); options(); sync(); seats(); setCam(camFull); moveCam(homeCam(), 500); scrollTo(0, 0);
  }
  function buttons() {
    const mine = phase === 'play' && !busy && game.turn === 0;
    $('bHint').disabled = !mine || !game.alive[0];
    $('bUndo').disabled = phase !== 'play' || !events.some(e => e.p === 0) || (busy && game.turn === 0);
  }

  // ---- 悔棋：退到我方上一次行棋之前
  $('bUndo').onclick = () => {
    let i = events.length - 1;
    while (i >= 0 && events[i].p !== 0) i--;
    if (i < 0) return;
    load(moves.slice(0, i), marks); persist(); say('轮到你走', '已退回到你上一步之前', 0); turn();
  };
  $('bHint').onclick = async () => {
    const my = ++req; busy = true; buttons(); sel = -1; targets.clear(); drawMarks();
    say('参谋推演中', '');
    const r = await ask(game.observe(0), 4);
    if (my !== req || phase !== 'play') return;
    busy = false; buttons();
    const id = game.at[r.from], path = game.movesFrom(r.from).get(r.to);
    select(id);
    $('over').insertAdjacentHTML('beforeend', `<path class="tip" d="${pathD(path)}"/>`);
    say('轮到你走', `建议用${NAMES[game.type[id]]}${game.at[r.to] >= 0 ? '去碰' + who((game.at[r.to] / PER) | 0) + '这枚棋子' : '走到虚线所指的位置'}`);
    hinted = true;
  };
  $('bQuit').onclick = () => ask3('结束这一局？', '结束后算认输，可以亮开所有棋子复盘。', [['继续下', () => {}], ['认输结束', () => finish('resign')]]);

  function ask3(t, p, bs) {
    $('askT').textContent = t; $('askP').textContent = p; $('askB').textContent = '';
    for (const [name, fn] of bs) { const b = document.createElement('button'); b.className = 'btn'; b.textContent = name; b.onclick = () => { picked = fn; $('dAsk').close(); }; $('askB').append(b); }
    let picked = bs[0][1];
    $('dAsk').onclose = () => picked();
    $('dAsk').showModal();
  }

  // ================================================================ 复盘
  let frames = [], at = 0, playing = 0;
  function prepReplay() {
    const g = new J.Game({ np: G.np, vis: 'open', layouts: G.lays, first: 0 });
    frames = [{ pos: g.pos.slice(), alive: g.alive.slice(), e: null }];
    for (const [a, b] of moves) { const e = g.play(a, b); frames.push({ pos: g.pos.slice(), alive: g.alive.slice(), e }); }
    at = frames.length - 1; $('rBar').max = at; $('rBar').value = at;
  }
  function show(k) {
    at = Math.max(0, Math.min(frames.length - 1, k)); $('rBar').value = at;
    const f = frames[at];
    game.pos.set(f.pos); game.alive = f.alive.slice(); game.at.fill(-1);
    for (let i = 0; i < game.n; i++) if (game.pos[i] >= 0) game.at[game.pos[i]] = i;
    last = f.e; sync();
    say(`第 ${at} / ${frames.length - 1} 步`, f.e ? describe(f.e, game.type).map(l => l[0]).join('；') || `${who(f.e.p)}${NAMES[game.type[f.e.a]]} 行进` : '开局布阵', f.e ? f.e.p : 0);
  }
  const stopPlay = () => { clearInterval(playing); playing = 0; $('rPlay').textContent = '播放'; };
  $('rBar').oninput = e => { stopPlay(); show(+e.target.value); };
  $('rPrev').onclick = () => { stopPlay(); show(at - 1); };
  $('rNext').onclick = () => { stopPlay(); show(at + 1); };
  $('rPlay').onclick = () => {
    if (playing) return stopPlay();
    if (at >= frames.length - 1) show(0);
    $('rPlay').textContent = '暂停';
    playing = setInterval(() => { if (at >= frames.length - 1) return stopPlay(); show(at + 1); if (last.res) { snd(last.res === BOTH ? 'both' : 'win'); boom(last.to, last.res === BOTH, last.p); } }, 520);
  };
  $('rExit').onclick = $('eAgain').onclick = () => { $('dEnd').close(); toSetup(); };
  $('eReplay').onclick = () => { $('dEnd').close(); show(0); };

  // ================================================================ 棋子情报
  let infoId = -1, infoAt = 0;
  function hideInfo() { $('info').hidden = true; infoId = -1; const q = document.querySelector('.look'); if (q) q.remove(); }
  function showInfo(id) {
    const p = (id / PER) | 0, o = view(), t = o.types[id], el = $('info');
    infoId = id;
    el.style.setProperty('--dot', `var(--c${p})`);
    let h = `<b>${who(p)}${t >= 0 ? NAMES[t] : '暗子'}</b>`;
    if (t < 0) {
      const a = computeOdds(), list = [];
      for (let q = 0; q < 12; q++) if (a[id * 12 + q] > 0.004) list.push([a[id * 12 + q], q]);
      list.sort((x, y) => y[0] - x[0]);
      h += `<span>${know.moved[id] ? '动过，不会是地雷或军旗' : '还没动过'}${know.kills[id] ? `，已吃 ${know.kills[id]} 子` : ''}</span>`;
      h += `<div class="odds">${list.slice(0, 5).map(([v, q]) => `<div><span>${NAMES[q]}</span><i style="width:${(100 * v / list[0][0]).toFixed(0)}%"></i><em>${Math.max(1, Math.round(v * 100))}%</em></div>`).join('')}</div>`;
      h += `<div id="marks">${[11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map(q => `<button data-t="${q}" class="${marks[id] === q ? 'on' : ''}">${CHARS[q]}</button>`).join('')}<button data-t="-1" style="grid-column:span 2">清除</button></div>`;
    } else if (p === 0) h += `<span>${t === FLAG || t === MINE ? NAMES[t] + '不能移动。' : B.hq[game.pos[id]] ? '进了大本营，不能再动。' : '四面被堵，暂时走不了。'}</span>`;
    el.innerHTML = h; el.hidden = false; infoAt = performance.now();
    $('over').insertAdjacentHTML('beforeend', `<rect class="ring look" x="${nx(game.pos[id]) - geo.tw / 2 - 2.5}" y="${ny(game.pos[id]) - geo.th / 2 - 3.5}" width="${geo.tw + 5}" height="${geo.th + 6}" rx="8"/>`); // 圈出正在查看的棋子
    // 贴着棋子放，出界则换边
    const r = svg.getBoundingClientRect(), s = r.width / cam.w, x = (nx(game.pos[id]) - cam.x) * s, y = (ny(game.pos[id]) - cam.y) * s;
    const w = el.offsetWidth, q = el.offsetHeight, half = geo.th * s / 2 + 8;
    el.style.left = Math.max(4, Math.min(r.width - w - 4, x - w / 2)) + 'px';
    const below = y + half + q < r.height, above = y - half - q > 4, spill = getComputedStyle($('side')).display === 'contents' && !$('board').classList.contains('zoomed'); // 竖屏时棋盘矮，宁可伸到棋盘下方也别盖住这枚棋子
    el.style.top = (below || (!above && spill) ? y + half : Math.max(4, y - half - q)) + 'px';
  }
  $('info').onclick = e => {
    const b = e.target.closest('[data-t]'); if (!b || performance.now() - infoAt < 300) return; // 刚弹出时的点击多半是点棋子的余波
    const t = +b.dataset.t;
    if (t < 0 || marks[infoId] === t) delete marks[infoId]; else marks[infoId] = t;
    persist(); hideInfo(); sync();
  };

  // ================================================================ 点按与拖动
  function local(ev) {
    const r = svg.getBoundingClientRect(), s = Math.min(r.width / cam.w, r.height / cam.h);
    return [cam.x + (ev.clientX - r.left - (r.width - cam.w * s) / 2) / s, cam.y + (ev.clientY - r.top - (r.height - cam.h * s) / 2) / s, s];
  }
  function near(x, y, ok, max = 1.25) { // 以半格为单位取最近节点，手指点偏一点也能命中
    let b = -1, bd = max;
    for (let n = 0; n < B.N; n++) { const d = Math.hypot((nx(n) - x) / (geo.cw / 2), (ny(n) - y) / (geo.ch / 2)); if (d < bd && ok(n)) { bd = d; b = n; } }
    return b;
  }
  function select(id) {
    sel = id; targets = new Map();
    if (id >= 0) {
      if (phase === 'setup') { for (let k = 0; k < PER; k++) if (cfg.lay[k] !== cfg.lay[id] && J.slotAllows(k, cfg.lay[id]) && J.slotAllows(id, cfg.lay[k])) targets.set(k, 1); }
      else targets = game.movesFrom(game.pos[id]);
      snd('pick');
    }
    drawMarks();
  }
  function swap(a, b) {
    [cfg.lay[a], cfg.lay[b]] = [cfg.lay[b], cfg.lay[a]]; saveCfg();
    sel = -1; targets.clear(); snd('move'); sync(); drawMarks(); formChips();
  }
  const slotAt = (x, y, ok) => { const n = near(x, y, n => B.nodes[n].p === 0 && !B.camp[n]); if (n < 0) return -1; const { r, c } = B.nodes[n], k = SLOTS.findIndex(q => q[0] === r && q[1] === c); return !ok || ok(k) ? k : -1; };
  const canPlay = () => phase === 'play' && !busy && game.turn === 0 && !game.over;
  const ownPiece = n => game.at[n] >= 0 && game.at[n] < PER && game.movesFrom(n).size > 0;

  function tap(x, y) {
    const open = !$('info').hidden; hideInfo();
    if (phase === 'setup') {
      const k = slotAt(x, y);
      if (k < 0 || k === sel) return select(-1);
      if (sel >= 0 && targets.has(k)) return swap(sel, k);
      return select(k);
    }
    if (canPlay()) {
      if (sel >= 0) { const t = near(x, y, n => targets.has(n)); if (t >= 0) return commit(t); }
      const o = near(x, y, ownPiece);
      if (o >= 0) return select(game.at[o] === sel ? -1 : game.at[o]);
    }
    if (sel >= 0) select(-1);
    const n = near(x, y, m => game && game.at[m] >= 0, 1);
    if (n >= 0 && !open && phase === 'play' && !watching && (game.at[n] >= PER || canPlay())) { const id = game.at[n]; if (id < PER || view().types[id] < 0) showInfo(id); }
  }

  const fingers = new Map();
  let drag = null;
  svg.addEventListener('pointerdown', e => {
    if (e.button) return;
    const [x, y] = local(e);
    if (e.isPrimary) fingers.clear(); // 清掉可能残留的触点，免得单指被当成双指
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size === 2 && phase !== 'setup') { // 双指缩放
      const [a, b] = [...fingers.values()]; drag = { pinch: Math.hypot(a[0] - b[0], a[1] - b[1]), cam: { ...cam }, mid: [x, y] }; return;
    }
    drag = { x: e.clientX, y: e.clientY, bx: x, by: y, cam: { ...cam }, moved: false, id: -1 };
    if (e.pointerType === 'mouse') { // 鼠标可直接拖动棋子
      if (phase === 'setup') { const k = slotAt(x, y); if (k >= 0 && near(x, y, () => true, 1) >= 0) drag.id = k; }
      else if (canPlay()) { const n = near(x, y, ownPiece, 1); if (n >= 0) drag.id = game.at[n]; }
    }
  });
  svg.addEventListener('pointermove', e => {
    if (!drag) return;
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (drag.pinch) {
      if (fingers.size < 2) return;
      const [a, b] = [...fingers.values()], k = Math.hypot(a[0] - b[0], a[1] - b[1]) / drag.pinch, c = drag.cam, w = c.w / k;
      const fx = (drag.mid[0] - c.x) / c.w, fy = (drag.mid[1] - c.y) / c.h;
      const n = clampCam({ x: drag.mid[0] - fx * w, y: drag.mid[1] - fy * w * c.h / c.w, w, h: 1 });
      zoomed(n.w < camFull.w * 0.97); setCam(n); return;
    }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 7) return;
    if (!drag.moved) { drag.moved = true; hideInfo(); try { svg.setPointerCapture(e.pointerId); } catch { /* 已松手 */ } if (drag.id >= 0) { select(drag.id); $('men').append(men[drag.id].el); } }
    const [x, y, s] = local(e);
    if (drag.id >= 0) put(drag.id, x, y);
    else if ($('board').classList.contains('zoomed')) setCam(clampCam({ ...drag.cam, x: drag.cam.x - dx / s, y: drag.cam.y - dy / s }));
  });
  const up = e => {
    fingers.delete(e.pointerId);
    const d = drag;
    if (!d || d.pinch) { if (!fingers.size) drag = null; return; }
    drag = null;
    if (e.type === 'pointercancel') { if (d.id >= 0 && d.moved) { select(-1); sync(); } return; }
    const [x, y] = local(e);
    if (!d.moved) return tap(x, y);
    if (d.id < 0) return;
    if (phase === 'setup') { const k = slotAt(x, y, q => targets.has(q)); if (k >= 0) return swap(d.id, k); }
    else if (canPlay()) { const t = near(x, y, n => targets.has(n), 1.1); if (t >= 0) { put(d.id, nx(game.pos[d.id]), ny(game.pos[d.id])); return commit(t); } }
    sync(); drawMarks();
  };
  svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  svg.addEventListener('touchend', e => { if (e.cancelable) e.preventDefault(); }, { passive: false }); // 不要再补发一次鼠标点击
  addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]') || /INPUT/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { hideInfo(); if (sel >= 0) select(-1); }
    if (phase === 'play' && e.key === 'h' && !$('bHint').disabled) $('bHint').click();
    if (phase === 'play' && e.key === 'u' && !$('bUndo').disabled) $('bUndo').click();
    if (phase === 'over' && e.key === 'ArrowLeft') $('rPrev').click();
    if (phase === 'over' && e.key === 'ArrowRight') $('rNext').click();
  });

  // ================================================================ 设置面板
  function seg(id, items, val, set) {
    const box = $(id); box.textContent = '';
    for (const [v, name] of items) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = name; b.setAttribute('aria-pressed', v === val); b.dataset.v = v;
      b.onclick = () => { set(v); saveCfg(); for (const q of box.children) q.setAttribute('aria-pressed', q === b); };
      box.append(b);
    }
  }
  const NOTE = {
    4: { dark: '只看得见自己的棋子，盟友的也要猜。', ally: '你和盟友互相看得见，敌方两家的棋子要猜。', open: '四家棋子全部亮开，纯拼算路。' },
    2: { dark: '只看得见自己的棋子。', open: '双方棋子全部亮开，纯拼算路。' },
  };
  function options() {
    const lv = J.LEVELS.slice(1).map((l, i) => [i + 1, l.name]);
    seg('oNp', [[4, '四人 2 对 2'], [2, '双人对决']], cfg.np, v => { if (cfg.np === v) return; cfg.np = v; if (v === 2 && cfg.vis === 'ally') cfg.vis = 'dark'; sel = -1; targets.clear(); drawLand(); sync(); setCam(homeCam()); layout(); visOpts(); });
    seg('oFoe', lv, cfg.foe, v => { cfg.foe = v; recNote(); });
    seg('oAlly', lv, cfg.ally, v => { cfg.ally = v; });
    seg('oSpeed', [[0, '慢'], [1, '标准'], [2, '快']], cfg.speed, v => { cfg.speed = v; });
    seg('oInfer', [[1, '开'], [0, '关']], cfg.infer, v => { cfg.infer = v; if (phase === 'play') sync(); });
    seg('oSound', [[1, '开'], [0, '关']], cfg.sound, v => { cfg.sound = v; });
    visOpts(); formChips();
    $('bResume').hidden = !store.get('game', null);
  }
  function recNote() { const t = recText(cfg); $('foeNote').textContent = t; $('foeNote').hidden = !t; }
  function visOpts() {
    const items = cfg.np === 4 ? [['dark', '暗棋'], ['ally', '双明'], ['open', '全明']] : [['dark', '暗棋'], ['open', '明棋']];
    const note = () => { $('visNote').textContent = NOTE[cfg.np][cfg.vis]; recNote(); };
    seg('oVis', items, cfg.vis, v => { cfg.vis = v; note(); });
    note(); $('allyBox').hidden = cfg.np !== 4;
  }
  const SHOWN = ['三角雷', '双炸护帅', '快攻', '藏锋', '两翼齐飞', '稳守反击'];
  function formChips() {
    const box = $('oForm'), same = t => t && t.every((x, i) => x === cfg.lay[i]);
    box.textContent = '';
    const add = (name, fn, on) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = name; if (on) b.className = 'on'; b.onclick = () => { fn(); saveCfg(); sel = -1; targets.clear(); snd('move'); sync(); drawMarks(); formChips(); }; box.append(b); };
    for (const n of SHOWN) { const f = J.FORMATIONS.find(q => q.name === n); add(n, () => { cfg.lay = f.types.slice(); }, same(f.types) || same(J.mirrorLayout(f.types))); }
    add('随机', () => { cfg.lay = J.makeLayout(Math.random); });
    add('左右对调', () => { cfg.lay = J.mirrorLayout(cfg.lay); });
    if (cfg.mine) add('我的阵型', () => { cfg.lay = cfg.mine.slice(); }, same(cfg.mine));
    if (!same(cfg.mine)) add('存为我的阵型', () => { cfg.mine = cfg.lay.slice(); });
  }
  $('bGo').onclick = begin;
  const resume = s => { try { G = s.G; drawLand(); load(s.moves, s.marks || {}); setCam(camFull); turn(); return true; } catch (x) { console.error(x); store.set('game', null); G = null; toSetup(); return false; } };
  $('bResume').onclick = () => { const s = store.get('game', null); if (s) resume(s); };
  $('bRules').onclick = () => { $('dRules').showModal(); $('dRules').scrollTop = 0; };
  $('bOpts').onclick = () => $('dOpts').showModal();
  document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });
  document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d && d.id !== 'dAsk') d.close(); }));
  $('order').innerHTML = [11, 10, 9, 8, 7, 6, 5, 4, 3].map(t => `<span>${NAMES[t]}</span>`).join('');

  function start(d) {
    drawLand(); layout(); options(); sync(); seats(); setCam(homeCam());
    if (d && d.G) resume(d);
  }
  // 装成桌面应用：只有 Claude 桌面端提供；在浏览器或离线文件里没有这个接口，按钮不出现
  async function icon() {
    await document.fonts.load('400 160px "JQ Title"', '军').catch(() => {});
    const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = c.height = 256;
    const box = (x, y, w, h, r, fill) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = fill; g.fill(); };
    box(8, 8, 240, 240, 54, '#1f4794'); box(20, 20, 216, 216, 43, '#f6f6f0');
    box(42, 48, 172, 168, 26, '#861a0c'); box(42, 44, 172, 158, 26, '#c6301d');
    g.strokeStyle = '#fff8eec0'; g.lineWidth = 4; g.beginPath(); g.roundRect(54, 56, 148, 134, 16); g.stroke();
    g.fillStyle = '#fff8ee'; g.font = '400 128px "JQ Title",sans-serif'; g.textAlign = 'center'; g.fillText('军', 128, 170);
    return c.toDataURL('image/png');
  }
  async function desktop() {
    const d = window.claude && window.claude.use && await window.claude.use('desktop');
    if (!d) return;
    if (d.app) { // 已经在桌面应用自己的窗口里
      d.window.setOptions({ width: 1240, height: 860, minWidth: 380, minHeight: 640 }).catch(() => {});
      await d.app.dock.setIcon(await icon());
    } else if (d.install && await d.install.state() === 'available') {
      $('bApp').hidden = false;
      $('bApp').onclick = () => d.install.request().then(s => { if (s === 'installed') $('bApp').hidden = true; }).catch(() => {});
    }
  }
  desktop().catch(() => {});

  // 页面更新后自动接回正在下的棋
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => phase === 'play' && moves.length ? { G, moves, marks } : {});
  if (hot && hot.ready) hot.ready(start); else start(hot && hot.data || {});
}
