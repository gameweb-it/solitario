// Classic Solitaire (Klondike) — PewPlay
// Cards are DOM elements drawn with CSS and inline SVG suits. Drag with Pointer Events, or tap a
// card to move it to the best spot. Plain script (no modules): works by opening index.html directly.
(function () {
  'use strict';

  const GAME_ID = 'solitario';
  const SUIT_RED = [false, true, true, false];         // 0 spades, 1 hearts, 2 diamonds, 3 clubs
  const RANKS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const SUIT_NAMES = ['spades', 'hearts', 'diamonds', 'clubs'];

  const store = {
    get(k, d) { try { const v = localStorage.getItem(GAME_ID + ':' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v)); } catch (e) { /* blocked */ } },
    del(k) { try { localStorage.removeItem(GAME_ID + ':' + k); } catch (e) { /* blocked */ } },
  };

  // ── DOM ───────────────────────────────────────────
  const $ = id => document.getElementById(id);
  const board = $('board'), hud = $('hud');
  const startEl = $('start'), overlay = $('overlay'), ovTitle = $('ov-title'), ovText = $('ov-text'), actionsEl = $('actions');
  const recordEl = $('record'), btnPlay = $('btn-play'), btnNew = $('btn-new');
  const btnUndo = $('btn-undo'), btnHint = $('btn-hint'), btnPause = $('btn-pause'), btnSound = $('btn-sound');
  const btnFs = $('btn-fullscreen'), btnNewDeal = $('btn-newdeal');
  const hudModeSub = $('hud-mode-sub'), foundFill = $('found-fill'), scoreboard = $('scoreboard');
  const stScore = $('st-score'), stMoves = $('st-moves'), stTime = $('st-time');
  const segBtns = Array.from(document.querySelectorAll('.seg-btn'));
  const srEl = $('sr-status');
  const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)');

  // ── state ─────────────────────────────────────────
  // G: the deal. Piles hold card objects {id, s, r, up}.
  let G = null;
  let drawPref = store.get('draw', 1) === 3 ? 3 : 1;
  let soundOn = store.get('sound', true);
  let screen = 'menu';            // menu | playing | paused | over
  let history = [];
  let auto = null;                // auto-finish timer
  let winAnim = null;
  let cursor = { name: 't0', i: 0 };   // keyboard cursor
  let selection = null;                // {from, i} picked up with Enter
  let kbActive = false;
  let suppressSave = false;            // screenshot/test arrangements never touch saves or stats
  const els = [];                 // card elements by id
  const slots = {};               // pile name -> slot element
  let L = null;                   // layout

  const PILES = ['stock', 'waste', 'f0', 'f1', 'f2', 'f3', 't0', 't1', 't2', 't3', 't4', 't5', 't6'];
  function pile(name) {
    if (name === 'stock') return G.stock;
    if (name === 'waste') return G.waste;
    if (name[0] === 'f') return G.found[+name[1]];
    return G.tab[+name[1]];
  }
  const isRed = c => SUIT_RED[c.s];
  const top = p => p[p.length - 1];
  const RANK_NAMES = ['', 'Ace', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Jack', 'Queen', 'King'];
  const cardName = c => RANK_NAMES[c.r] + ' of ' + SUIT_NAMES[c.s];
  function announce(text) { srEl.textContent = ''; srEl.textContent = text; }
  function pileName(name) {
    if (name === 'stock') return 'the stock';
    if (name === 'waste') return 'the waste';
    if (name[0] === 'f') return 'a foundation';
    return 'column ' + (+name[1] + 1);
  }

  // ── sound ─────────────────────────────────────────
  let actx = null;
  function audio() {
    if (!soundOn) return null;
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { actx = new AC(); } catch (e) { return null; }
    }
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(f, dur, type, vol, delay) {
    const a = audio(); if (!a) return;
    const t = a.currentTime + (delay || 0);
    const o = a.createOscillator(), g = a.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.08, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  const sfx = {
    place() { tone(520, 0.05, 'triangle', 0.07); },
    found() { tone(660, 0.06, 'triangle', 0.08); tone(880, 0.08, 'triangle', 0.06, 0.05); },
    flip() { tone(380, 0.04, 'sine', 0.06); },
    draw() { tone(300, 0.03, 'triangle', 0.05); },
    no() { tone(150, 0.12, 'sine', 0.07); },
    win() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.25, 'triangle', 0.1, i * 0.1)); },
    click() { tone(660, 0.04, 'sine', 0.04); },
  };

  // ── deal ──────────────────────────────────────────
  function newDeal(draw) {
    const deck = [];
    for (let s = 0; s < 4; s++) for (let r = 1; r <= 13; r++) deck.push({ id: s * 13 + r - 1, s, r, up: false });
    for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = deck[i]; deck[i] = deck[j]; deck[j] = t; }
    G = { stock: [], waste: [], found: [[], [], [], []], tab: [[], [], [], [], [], [], []], draw, score: 0, moves: 0, time: 0, started: false, won: false };
    for (let c = 0; c < 7; c++) for (let k = 0; k <= c; k++) { const card = deck.pop(); card.up = k === c; G.tab[c].push(card); }
    while (deck.length) G.stock.push(deck.pop());
    history = [];
  }

  // ── rules ─────────────────────────────────────────
  function canFound(card, fi) {
    const f = G.found[fi];
    if (!f.length) return card.r === 1;
    const t = top(f);
    return t.s === card.s && card.r === t.r + 1;
  }
  function canTab(card, ti) {
    const t = top(G.tab[ti]);
    if (!t) return card.r === 13;
    return t.up && isRed(t) !== isRed(card) && card.r === t.r - 1;
  }
  function foundFor(card) {
    for (let i = 0; i < 4; i++) if (G.found[i].length && canFound(card, i)) return i;
    for (let i = 0; i < 4; i++) if (canFound(card, i)) return i;
    return -1;
  }
  // which cards can be picked up from pile `name` starting at index `i`
  function movable(name, i) {
    const p = pile(name);
    if (i < 0 || i >= p.length || !p[i].up) return false;
    if (name === 'stock') return false;
    if (name === 'waste' || name[0] === 'f') return i === p.length - 1;
    return true;   // tableau: any face-up card starts a valid run (runs are always built correctly)
  }
  function legal(from, i, to) {
    if (from === to || to === 'stock' || to === 'waste') return false;
    const p = pile(from), card = p[i];
    if (!movable(from, i)) return false;
    if (to[0] === 'f') return i === p.length - 1 && canFound(card, +to[1]);
    return canTab(card, +to[1]);
  }

  function snapshot() { return JSON.stringify(G); }
  function pushHistory() { history.push(snapshot()); if (history.length > 400) history.shift(); }
  function addScore(n) { G.score = Math.max(0, G.score + n); }
  function begin() {
    if (G.started) return;
    G.started = true;
    if (!suppressSave) { const st = stats(); st.played++; saveStats(st); }
  }

  function move(from, i, to, fromAuto) {
    if (!legal(from, i, to)) return false;
    if (!fromAuto) pushHistory();
    begin();
    const src = pile(from), dst = pile(to);
    const cards = src.splice(i);
    cards.forEach(c => dst.push(c));
    if (to[0] === 'f') addScore(from[0] === 'f' ? 0 : 10);
    else if (from === 'waste') addScore(5);
    else if (from[0] === 'f') addScore(-15);
    G.moves++;
    let flipped = false;
    if (from[0] === 't' && src.length && !top(src).up) { top(src).up = true; addScore(5); flipped = true; }
    if (to[0] === 'f') sfx.found(); else sfx.place();
    if (flipped) sfx.flip();
    if (!fromAuto) announce(cardName(cards[0]) + (cards.length > 1 ? ' with ' + (cards.length - 1) + ' more' : '') +
      ' moved to ' + pileName(to) + '.' + (flipped ? ' ' + cardName(top(src)) + ' turned over.' : ''));
    after([to]);
    return true;
  }
  function drawStock() {
    if (screen !== 'playing' || auto) return;
    if (!G.stock.length && !G.waste.length) { sfx.no(); return; }
    pushHistory();
    begin();
    if (G.stock.length) {
      for (let k = 0; k < G.draw && G.stock.length; k++) { const c = G.stock.pop(); c.up = true; G.waste.push(c); }
      sfx.draw();
      announce('Dealt ' + G.draw + (G.draw === 1 ? ' card' : ' cards') + '. ' + cardName(top(G.waste)) + ' on the waste.');
    } else {
      while (G.waste.length) { const c = G.waste.pop(); c.up = false; G.stock.push(c); }
      addScore(G.draw === 1 ? -100 : -20);
      sfx.flip();
      announce('Waste turned back over onto the stock.');
    }
    G.moves++;
    after(['waste']);
  }
  function undo() {
    if (screen !== 'playing' || auto || !history.length) { if (!history.length) sfx.no(); return; }
    const t = G.time;
    G = JSON.parse(history.pop());
    G.time = t;                     // il tempo non torna indietro
    G.moves++;
    sfx.place();
    announce('Move undone. ' + G.moves + ' moves.');
    after([]);
  }

  // after every change: draw, save, look for the end
  function after(raised) {
    clearHint();
    render(raised);
    updateHud();
    save();
    if (isWon()) return win();
    if (canAutoFinish()) startAuto();
  }
  const isWon = () => G.found.every(f => f.length === 13);
  const canAutoFinish = () => !G.stock.length && !G.waste.length && G.tab.every(t => t.every(c => c.up));

  // ── auto finish ───────────────────────────────────
  function startAuto() {
    if (auto) return;
    updateHud();
    auto = setInterval(() => {
      if (screen !== 'playing') return;
      // the lowest card that can go up
      let best = null;
      for (let t = 0; t < 7; t++) {
        const p = G.tab[t];
        if (!p.length) continue;
        const c = top(p), f = foundFor(c);
        if (f >= 0 && (!best || c.r < best.c.r)) best = { from: 't' + t, i: p.length - 1, to: 'f' + f, c };
      }
      if (!best) { stopAuto(); return; }
      move(best.from, best.i, best.to, true);
    }, 110);
  }
  function stopAuto() { if (auto) { clearInterval(auto); auto = null; } updateHud(); }

  // ── tap: send a card to the best spot ─────────────
  function bestTarget(from, i) {
    const p = pile(from), card = p[i];
    if (i === p.length - 1 && from[0] !== 'f') {
      const f = foundFor(card);
      if (f >= 0) return 'f' + f;
    }
    let empty = null;
    for (let t = 0; t < 7; t++) {
      const to = 't' + t;
      if (to === from || !legal(from, i, to)) continue;
      if (G.tab[t].length) return to;
      if (empty === null) empty = to;
    }
    // a King already at the bottom of its column has nothing to gain from an empty column
    if (empty && !(from[0] === 't' && i === 0)) return empty;
    return null;
  }

  // ── hint ──────────────────────────────────────────
  function findHint() {
    // 1. up to a foundation
    for (let t = 0; t < 7; t++) {
      const p = G.tab[t];
      if (p.length && foundFor(top(p)) >= 0) return { from: 't' + t, i: p.length - 1, to: 'f' + foundFor(top(p)) };
    }
    if (G.waste.length && foundFor(top(G.waste)) >= 0) return { from: 'waste', i: G.waste.length - 1, to: 'f' + foundFor(top(G.waste)) };
    // 2. tableau runs that turn over a card or empty a column for a King
    for (let t = 0; t < 7; t++) {
      const p = G.tab[t];
      const i = p.findIndex(c => c.up);
      if (i < 0) continue;
      if (i === 0) continue;                       // nothing to reveal
      for (let u = 0; u < 7; u++) if (u !== t && legal('t' + t, i, 't' + u)) return { from: 't' + t, i, to: 't' + u };
    }
    // 3. waste to tableau
    if (G.waste.length) {
      for (let u = 0; u < 7; u++) if (legal('waste', G.waste.length - 1, 't' + u)) return { from: 'waste', i: G.waste.length - 1, to: 't' + u };
    }
    // 4. stock
    if (G.stock.length || G.waste.length) {
      if (stockUseful()) return { stock: true };
    }
    // 5. a tableau move that lets a buried card reach a foundation
    for (let t = 0; t < 7; t++) {
      const p = G.tab[t];
      for (let i = p.findIndex(c => c.up); i > 0 && i < p.length; i++) {
        const under = p[i - 1];
        if (!under.up || foundFor(under) < 0) continue;
        for (let u = 0; u < 7; u++) if (u !== t && legal('t' + t, i, 't' + u)) return { from: 't' + t, i, to: 't' + u };
      }
    }
    return null;
  }
  // can any card that will come out of the stock or waste be played somewhere?
  function stockUseful() {
    const cards = G.stock.concat(G.waste);
    for (const c of cards) {
      if (foundFor(c) >= 0) return true;
      for (let u = 0; u < 7; u++) if (canTab(c, u)) return true;
    }
    return false;
  }
  let hintTimer = 0;
  function clearHint() {
    clearTimeout(hintTimer);
    board.querySelectorAll('.hint').forEach(e => e.classList.remove('hint'));
  }
  function showHint() {
    if (screen !== 'playing' || auto) return;
    clearHint();
    const h = findHint();
    if (!h) {
      sfx.no();
      announce('No useful moves left. Undo a few moves or start a new deal.');
      showPanel('No moves left', 'There are no useful moves on this table.\nUndo a few moves or start a new deal.', [
        ['New deal', () => startGame(G.draw), true],
        ['Undo last move', () => { hidePanels(); screen = 'playing'; undo(); }, false, !history.length],
        ['Keep looking', () => { hidePanels(); screen = 'playing'; }],
      ]);
      screen = 'paused';
      return;
    }
    sfx.click();
    if (h.stock) slots.stock.classList.add('hint');
    else {
      for (let k = h.i; k < pile(h.from).length; k++) els[pile(h.from)[k].id].classList.add('hint');
      const dst = pile(h.to);
      if (dst.length) els[top(dst).id].classList.add('hint'); else slots[h.to].classList.add('hint');
    }
    announce(h.stock ? 'Hint: deal from the stock.'
      : 'Hint: move the ' + cardName(pile(h.from)[h.i]) + ' from ' + pileName(h.from) + ' to ' + pileName(h.to) + '.');
    hintTimer = setTimeout(clearHint, 1600);
  }

  // ── layout ────────────────────────────────────────
  // field ≥ 16 px from the screen edges (22 at the sides and 20 at the bottom so the edge columns keep out
  // of the rounded corners), below the top bar, plus the safe area.
  let SAFE = { t: 0, r: 0, b: 0, l: 0 };
  function readSafe() {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.appendChild(d);
    const cs = getComputedStyle(d);
    SAFE = { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
    d.remove();
  }
  function layout() {
    readSafe();
    const W = window.innerWidth, H = window.innerHeight;
    const side = W < 560 ? 16 : 26, bottom = H < 520 ? 62 : 86;
    const left = SAFE.l + side, right = W - SAFE.r - side;
    const topY = scoreboard.getBoundingClientRect().bottom + 12;
    const B = H - SAFE.b - bottom;
    const gapK = 0.1;
    const cwW = (right - left) / (7 + 6 * gapK);
    const cwH = (B - topY) / (3.7 * 1.4);
    const cw = Math.max(28, Math.floor(Math.min(cwW, cwH, 118)));
    const ch = Math.round(cw * 1.4);
    const gap = Math.round(cw * gapK);
    const bw = cw * 7 + gap * 6;
    const x0 = Math.round(left + (right - left - bw) / 2);
    const col = i => x0 + i * (cw + gap);
    const tabY = Math.round(topY + ch + Math.max(10, ch * 0.16));
    L = { cw, ch, gap, x0, topY: Math.round(topY), tabY, B, col };
    document.documentElement.style.setProperty('--cw', cw + 'px');
    document.documentElement.style.setProperty('--ch', ch + 'px');
    const pos = {
      stock: [col(0), L.topY], waste: [col(1), L.topY],
      f0: [col(3), L.topY], f1: [col(4), L.topY], f2: [col(5), L.topY], f3: [col(6), L.topY],
    };
    for (let t = 0; t < 7; t++) pos['t' + t] = [col(t), tabY];
    L.pos = pos;
    for (const n of PILES) { slots[n].style.left = pos[n][0] + 'px'; slots[n].style.top = pos[n][1] + 'px'; }
  }
  // positions of every card of a tableau column (compressed when the column is too long)
  function columnOffsets(p) {
    let fd = L.ch * 0.12, fu = L.ch * 0.3;
    let need = 0;
    for (let k = 0; k < p.length - 1; k++) need += p[k].up ? fu : fd;
    const room = L.B - L.tabY - L.ch;
    if (need > room && need > 0) { const f = Math.max(0, room) / need; fd *= f; fu *= f; }
    const out = []; let y = 0;
    for (let k = 0; k < p.length; k++) { out.push(Math.round(y)); y += p[k].up ? fu : fd; }
    return out;
  }
  function cardPos(name) {
    const p = pile(name), base = L.pos[name], out = [];
    if (name[0] === 't') {
      const off = columnOffsets(p);
      for (let k = 0; k < p.length; k++) out.push([base[0], base[1] + off[k]]);
    } else if (name === 'waste') {
      const fan = G.draw === 3 ? Math.round(L.cw * 0.28) : 0;
      const n = p.length, shown = Math.min(3, n);
      for (let k = 0; k < n; k++) {
        const j = k - (n - shown);      // 0..2 for the visible fan
        out.push([base[0] + (j > 0 ? j * fan : 0), base[1]]);
      }
    } else for (let k = 0; k < p.length; k++) out.push([base[0], base[1]]);
    return out;
  }

  // ── drawing ───────────────────────────────────────
  function makeCard(c) {
    const e = document.createElement('div');
    e.className = 'card ' + (SUIT_RED[c.s] ? 'red' : 'black');
    e.dataset.id = c.id;
    const su = '<svg viewBox="0 0 100 100" class="%c"><use href="#su-' + c.s + '"/></svg>';
    let html = '<span class="rk">' + RANKS[c.r] + '</span>' + su.replace('%c', 'sm');
    if (c.r > 10) html += '<span class="pic">' + RANKS[c.r] + '</span>';
    else html += su.replace('%c', 'big');
    e.innerHTML = html;
    e.setAttribute('role', 'img');
    e.setAttribute('aria-label', RANKS[c.r] + ' of ' + SUIT_NAMES[c.s]);
    return e;
  }
  function buildBoard() {
    for (const n of PILES) {
      const s = document.createElement('div');
      s.className = 'slot' + (n === 'stock' ? ' stock' : '');
      s.dataset.pile = n;
      if (n === 'stock') s.innerHTML = '<svg viewBox="0 0 24 24"><path d="M19 12a7 7 0 1 1-2.05-4.95"/><path d="M19.5 4.5v4h-4"/></svg>';
      board.appendChild(s); slots[n] = s;
    }
    for (let s = 0; s < 4; s++) for (let r = 1; r <= 13; r++) {
      const e = makeCard({ id: s * 13 + r - 1, s, r });
      board.appendChild(e); els.push(e);
    }
  }
  function render(raised) {
    if (!G) return;
    const lift = new Set();
    (raised || []).forEach(n => pile(n).forEach(c => lift.add(c.id)));
    els.forEach(e => { e.style.visibility = 'hidden'; });
    for (const n of PILES) {
      const p = pile(n), ps = cardPos(n);
      for (let k = 0; k < p.length; k++) {
        const c = p[k], e = els[c.id];
        e.classList.toggle('down', !c.up);
        e.setAttribute('aria-label', c.up ? cardName(c) : 'Face-down card');
        e.style.left = ps[k][0] + 'px';
        e.style.top = ps[k][1] + 'px';
        // cards that just moved fly above the others, then settle
        e.style.zIndex = (lift.has(c.id) ? 500 : 10) + k;
        e.style.visibility = '';
      }
    }
    if (lift.size) setTimeout(() => { if (G) for (const n of PILES) pile(n).forEach((c, k) => { if (!drag || !drag.ids.includes(c.id)) els[c.id].style.zIndex = 10 + k; }); }, 200);
    slots.stock.classList.toggle('spent', !G.waste.length);
    paintCursor();
  }
  function cursorEl() {
    const p = pile(cursor.name);
    if (!p.length) return slots[cursor.name];
    const i = cursor.name[0] === 't' ? Math.min(cursor.i, p.length - 1) : p.length - 1;
    return els[p[i].id];
  }
  function paintCursor() {
    board.querySelectorAll('.cursor, .selected').forEach(e => e.classList.remove('cursor', 'selected'));
    if (!kbActive || screen !== 'playing' || !G) return;
    const ce = cursorEl(); if (ce) ce.classList.add('cursor');
    if (selection) pile(selection.from).slice(selection.i).forEach(c => els[c.id].classList.add('selected'));
  }
  function clampCursor() {
    const p = pile(cursor.name);
    cursor.i = cursor.name[0] === 't' ? Math.max(0, Math.min(cursor.i, p.length - 1)) : Math.max(0, p.length - 1);
  }
  function describeCursor() {
    const p = pile(cursor.name);
    if (cursor.name === 'stock') return p.length ? 'Stock, ' + p.length + ' cards. Press Enter to deal.' : 'Stock empty. Press Enter to turn the waste over.';
    if (!p.length) return (cursor.name[0] === 'f' ? 'Empty foundation.' : cursor.name === 'waste' ? 'Waste empty.' : 'Empty column ' + (+cursor.name[1] + 1) + '. Only a King can go here.');
    const i = cursor.name[0] === 't' ? Math.min(cursor.i, p.length - 1) : p.length - 1;
    const c = p[i];
    if (!c.up) return 'Face-down card, ' + pileName(cursor.name) + '.';
    return cardName(c) + ', ' + pileName(cursor.name) + (selection ? '. Press Enter to drop the picked-up cards here.' : '.');
  }
  function invalidReason(from, i, to) {
    const card = pile(from)[i];
    if (to[0] === 'f') {
      const f = pile(to);
      if (i !== pile(from).length - 1) return 'Only the top card can go to a foundation.';
      return f.length ? 'That foundation wants the ' + RANK_NAMES[top(f).r + 1] + ' of ' + SUIT_NAMES[top(f).s] + '.'
                      : 'An empty foundation starts with an Ace.';
    }
    const t = top(pile(to));
    if (!t) return 'Only a King can fill an empty column.';
    if (!t.up) return 'That card is still face down.';
    return cardName(card) + ' does not stack on ' + cardName(t) + ': it needs a ' +
      (isRed(t) ? 'black ' : 'red ') + RANK_NAMES[card.r + 1] + '.';
  }
  function fmtTime(s) { s = Math.floor(s); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function updateHud() {
    if (!G) return;
    stScore.textContent = G.score;
    stMoves.textContent = G.moves;
    stTime.textContent = fmtTime(G.time);
    btnUndo.disabled = !history.length || !!auto;
    const home = G.found.reduce((n, f) => n + f.length, 0);
    foundFill.style.width = (home / 52 * 100) + '%';
    hudModeSub.textContent = 'Draw ' + G.draw + ' · ' + home + '/52 home';
  }

  // ── drag & tap ────────────────────────────────────
  let drag = null;
  let lastTap = { id: -1, t: 0 };
  function locate(id) {
    for (const n of PILES) { const i = pile(n).findIndex(c => c.id === id); if (i >= 0) return { name: n, i }; }
    return null;
  }
  board.addEventListener('pointerdown', e => {
    audio();
    if (kbActive || selection) { kbActive = false; selection = null; paintCursor(); }
    if (screen !== 'playing' || auto || drag) return;
    const ce = e.target.closest('.card'), se = e.target.closest('.slot');
    if (!ce) {
      if (se && se.dataset.pile === 'stock') { e.preventDefault(); drawStock(); }
      return;
    }
    const at = locate(+ce.dataset.id);
    if (!at) return;
    e.preventDefault();
    if (at.name === 'stock') { drawStock(); return; }
    if (!movable(at.name, at.i)) return;
    const p = pile(at.name);
    const ids = p.slice(at.i).map(c => c.id);
    drag = {
      pid: e.pointerId, from: at.name, i: at.i, ids, x: e.clientX, y: e.clientY, moved: false,
      start: ids.map(id => [parseFloat(els[id].style.left), parseFloat(els[id].style.top)]),
    };
    try { board.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  });
  board.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pid) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    if (!drag.moved) { drag.moved = true; clearHint(); }
    drag.ids.forEach((id, k) => {
      const el = els[id];
      el.classList.add('lift');
      el.style.zIndex = 2000 + k;
      el.style.left = (drag.start[k][0] + dx) + 'px';
      el.style.top = (drag.start[k][1] + dy) + 'px';
    });
  });
  function endDrag(e, cancel) {
    if (!drag || e.pointerId !== drag.pid) return;
    const d = drag;
    drag = null;
    d.ids.forEach(id => els[id].classList.remove('lift'));
    if (cancel) { render(); return; }
    if (!d.moved) {
      // tap
      const id = d.ids[0], now = performance.now();
      if (lastTap.id === id && now - lastTap.t < 400) { render(); return; }   // second click of a double click
      if (d.from[0] === 'f') { render(); return; }                               // foundation cards come back only by dragging
      const to = bestTarget(d.from, d.i);
      if (to && move(d.from, d.i, to)) { lastTap = { id, t: now }; return; }
      sfx.no();
      els[id].classList.remove('shake'); void els[id].offsetWidth; els[id].classList.add('shake');
      render();
      return;
    }
    const to = dropTarget(d);
    if (!to || !move(d.from, d.i, to)) render([d.from]);
  }
  board.addEventListener('pointerup', e => endDrag(e, false));
  board.addEventListener('pointercancel', e => endDrag(e, true));
  board.addEventListener('contextmenu', e => e.preventDefault());
  // the pile under the dragged card that overlaps it most and accepts it
  function dropTarget(d) {
    const el = els[d.ids[0]];
    const x = parseFloat(el.style.left), y = parseFloat(el.style.top);
    let best = null, bestA = 0;
    for (const n of PILES) {
      if (n === d.from || n === 'stock' || n === 'waste') continue;
      if (n[0] === 'f' && d.ids.length > 1) continue;
      const p = pile(n), ps = cardPos(n);
      const px = L.pos[n][0], py = p.length ? ps[p.length - 1][1] : L.pos[n][1];
      const ox = Math.min(x + L.cw, px + L.cw) - Math.max(x, px);
      const oy = Math.min(y + L.ch, py + L.ch) - Math.max(y, py);
      const a = ox > 0 && oy > 0 ? ox * oy : 0;
      if (a > bestA && legal(d.from, d.i, n)) { bestA = a; best = n; }
    }
    return best;
  }
  board.addEventListener('dblclick', e => e.preventDefault());

  // ── flow ──────────────────────────────────────────
  function stats(draw) { return store.get('stats-' + (draw || (G ? G.draw : drawPref)), { played: 0, won: 0, best: 0, bestTime: 0 }); }
  function saveStats(st, draw) { store.set('stats-' + (draw || G.draw), st); }
  // only a started, unfinished deal is saved; a new deal or a win removes the save explicitly
  function save() { if (!suppressSave && G && !G.won && G.started && (screen === 'playing' || screen === 'paused')) store.set('save', G); }

  function startGame(draw) {
    stopAuto(); stopWinAnim();
    suppressSave = false; selection = null; kbActive = false; cursor = { name: 't0', i: 0 };
    newDeal(draw);
    announce('New deal, draw ' + draw + '. Seven columns, four foundations to build from Ace to King.');
    screen = 'playing';
    hidePanels();
    render(); updateHud();
    store.del('save');
  }
  function continueGame() {
    const s = store.get('save', null);
    if (!s) { startGame(drawPref); return; }
    stopAuto(); stopWinAnim();
    suppressSave = false; selection = null; kbActive = false; cursor = { name: 't0', i: 0 };
    G = s; history = [];
    announce('Continued your saved game, draw ' + G.draw + ', ' + G.moves + ' moves so far.');
    screen = 'playing';
    hidePanels();
    render(); updateHud();
    if (canAutoFinish()) startAuto();
  }
  function win() {
    stopAuto();
    G.won = true;
    const bonus = G.time >= 30 ? Math.round(700000 / G.time) : 0;
    G.score += bonus;
    updateHud();
    const st = stats();
    const newBest = G.score > st.best;
    if (!suppressSave) {
      st.won++; st.played = Math.max(st.played, st.won);
      if (newBest) st.best = G.score;
      if (!st.bestTime || G.time < st.bestTime) st.bestTime = Math.floor(G.time);
      saveStats(st);
      store.del('save');
    }
    announce('You win! Score ' + G.score + ', ' + G.moves + ' moves, ' + fmtTime(G.time) + '.');
    screen = 'over';
    sfx.win();
    const text = 'Score ' + G.score + (bonus ? ' (time bonus +' + bonus + ')' : '') + (newBest ? ' · new best!' : '') +
      '\nTime ' + fmtTime(G.time) + ' · ' + G.moves + ' moves\nDraw ' + G.draw + ': ' + st.won + ' won of ' + st.played + ' · best ' + st.best;
    winAnimation(() => showPanel('You win!', text, [
      ['New deal', () => startGame(G.draw), true],
      ['Main menu', openMenu],
    ]));
  }
  // simple ending: the foundation cards jump off one at a time and bounce down the screen
  function winAnimation(done) {
    stopWinAnim();
    if (REDUCED.matches) { done(); return; }
    const H = window.innerHeight, W = window.innerWidth;
    const fliers = [];
    let n = 0, t0 = performance.now(), last = t0;
    const order = [];
    for (let r = 12; r >= 0; r--) for (let f = 0; f < 4; f++) order.push(G.found[f][r]);
    function frame(now) {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      while (n < order.length && now - t0 > n * 70) {
        const c = order[n++], e = els[c.id];
        e.classList.add('fly'); e.style.zIndex = 3000 + n;
        fliers.push({ e, x: parseFloat(e.style.left), y: parseFloat(e.style.top), vx: (Math.random() < 0.5 ? -1 : 1) * (120 + Math.random() * 220), vy: -150 - Math.random() * 250 });
      }
      for (const f of fliers) {
        f.vy += 1400 * dt; f.x += f.vx * dt; f.y += f.vy * dt;
        if (f.y > H - L.ch - SAFE.b - 20) { f.y = H - L.ch - SAFE.b - 20; f.vy = -Math.abs(f.vy) * 0.62; }
        f.e.style.left = f.x + 'px'; f.e.style.top = f.y + 'px';
        f.e.style.visibility = f.x < -L.cw || f.x > W ? 'hidden' : '';
      }
      if (now - t0 > 70 * order.length + 1200) { stopWinAnim(); render(); done(); return; }
      winAnim = requestAnimationFrame(frame);
    }
    winAnim = requestAnimationFrame(frame);
    winAnim_done = done;
  }
  let winAnim_done = null;
  function stopWinAnim() {
    if (winAnim) cancelAnimationFrame(winAnim);
    winAnim = null; winAnim_done = null;
    els.forEach(e => { e.classList.remove('fly'); e.style.visibility = ''; });
  }
  function skipWinAnim() { if (winAnim && winAnim_done) { const d = winAnim_done; stopWinAnim(); render(); d(); } }
  document.addEventListener('pointerdown', () => skipWinAnim());

  function openMenu() {
    stopAuto(); stopWinAnim();
    save();
    screen = 'menu';
    overlay.classList.add('hidden');
    startEl.classList.remove('hidden');
    hud.classList.add('hidden');
    startEl.scrollTop = 0;
    paintMenu();
  }
  function paintMenu() {
    segBtns.forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.draw) === drawPref)));
    const s = store.get('save', null);
    btnPlay.textContent = s ? 'Continue (draw ' + s.draw + ')' : 'Play';
    btnNew.classList.toggle('hidden', !s);
    const st = stats(drawPref);
    recordEl.textContent = st.played ? 'Draw ' + drawPref + ': ' + st.won + ' won of ' + st.played + (st.best ? ' · best score ' + st.best : '') + (st.bestTime ? ' · fastest ' + fmtTime(st.bestTime) : '') : '';
  }
  function showPanel(title, text, buttons) {
    ovTitle.textContent = title;
    ovText.textContent = text;
    actionsEl.innerHTML = '';
    for (const [label, fn, primary, disabled] of buttons) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pp-btn' + (primary ? ' primary' : '');
      b.textContent = label;
      if (disabled) b.disabled = true;
      press(b, fn);
      actionsEl.appendChild(b);
    }
    overlay.classList.remove('hidden');
    hud.classList.remove('hidden');
    const p = actionsEl.querySelector('.primary');
    if (p) { try { p.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
  }
  function hidePanels() {
    overlay.classList.add('hidden'); startEl.classList.add('hidden'); hud.classList.remove('hidden');
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    requestAnimationFrame(() => { layout(); render(); });
  }
  function pause() {
    if (screen !== 'playing') return;
    selection = null;
    if (drag) { drag.ids.forEach(id => els[id].classList.remove('lift')); drag = null; render(); }
    screen = 'paused';
    announce('Paused. Score ' + G.score + ', ' + G.moves + ' moves.');
    showPanel('Paused', 'Score ' + G.score + ' · ' + G.moves + ' moves · ' + fmtTime(G.time), [
      ['Resume', resume, true],
      ['New deal', () => startGame(G.draw)],
      ['Main menu', openMenu],
    ]);
  }
  function resume() {
    if (screen !== 'paused') return;
    screen = 'playing';
    hidePanels();
  }
  function confirmNew() {
    if (screen !== 'playing') return;
    if (!G.started) { startGame(G.draw); return; }
    screen = 'paused';
    showPanel('New deal', 'Start a new deal? This game will count as lost.', [
      ['New deal', () => startGame(G.draw), true],
      ['Keep playing', resume],
    ]);
  }
  function setSound(on) {
    soundOn = on; store.set('sound', on);
    btnSound.setAttribute('aria-pressed', String(on));
    btnSound.setAttribute('aria-label', on ? 'Sound on' : 'Sound off');
  }

  // ── clock ─────────────────────────────────────────
  let lastT = performance.now();
  function tick(now) {
    const dt = Math.min(0.25, (now - lastT) / 1000); lastT = now;
    if (screen === 'playing' && G && G.started && !G.won && !document.hidden) {
      const before = Math.floor(G.time / 10);
      G.time += dt;
      if (Math.floor(G.time / 10) > before) { addScore(-2); }
      if (Math.floor(G.time) !== Math.floor(G.time - dt)) { updateHud(); if (Math.floor(G.time) % 5 === 0) save(); }
    }
    requestAnimationFrame(tick);
  }

  // ── keyboard & buttons ───────────────────────────
  document.addEventListener('keydown', e => {
    const onButton = e.target && e.target.tagName === 'BUTTON';
    if (e.code === 'KeyM' && !e.repeat) { setSound(!soundOn); announce(soundOn ? 'Sound on.' : 'Sound off.'); return; }
    if (e.code === 'Escape' && fsElement()) return; // Esc esce dal fullscreen, niente pausa
    if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
      e.preventDefault();
      if (screen === 'playing' && e.code === 'Escape' && selection) {
        selection = null; paintCursor(); announce('Selection cancelled.'); return;
      }
      if (screen === 'playing') pause();
      else if (screen === 'paused' && !overlay.classList.contains('hidden') && ovTitle.textContent === 'Paused') resume();
      return;
    }
    if (screen !== 'playing') return;      // menus and panels: keyboard goes to the buttons
    if (onButton) e.target.blur();
    if (e.code.startsWith('Arrow')) {
      e.preventDefault();
      kbActive = true;
      const topRow = ['stock', 'waste', null, 'f0', 'f1', 'f2', 'f3'];
      const colOf = name => name[0] === 't' ? +name[1] : topRow.indexOf(name);
      const col = colOf(cursor.name), inTab = cursor.name[0] === 't';
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        const d = e.code === 'ArrowLeft' ? -1 : 1;
        let nc = col + d;
        if (!inTab && nc === 2) nc += d;                    // the gap beside the waste
        nc = Math.max(0, Math.min(6, nc));
        if (!inTab && nc === 2) nc = col;
        cursor.name = inTab ? 't' + nc : topRow[nc];
        cursor.i = pile(cursor.name).length - 1;
      } else if (e.code === 'ArrowUp') {
        if (inTab && cursor.i > 0) cursor.i--;
        else if (inTab) { cursor.name = col === 2 ? 'waste' : topRow[col]; cursor.i = pile(cursor.name).length - 1; }
      } else if (e.code === 'ArrowDown') {
        if (!inTab) { cursor.name = 't' + col; cursor.i = pile(cursor.name).length - 1; }
        else if (cursor.i < pile(cursor.name).length - 1) cursor.i++;
      }
      clampCursor(); paintCursor(); announce(describeCursor());
    }
    else if (e.code === 'Enter') {
      e.preventDefault();
      kbActive = true; clampCursor();
      if (selection) {
        if (cursor.name === selection.from) { selection = null; paintCursor(); announce('Selection cancelled.'); }
        else if (move(selection.from, selection.i, cursor.name)) { selection = null; clampCursor(); paintCursor(); }
        else { sfx.no(); announce(invalidReason(selection.from, selection.i, cursor.name)); }
      } else if (cursor.name === 'stock') drawStock();
      else if (movable(cursor.name, cursor.i)) {
        selection = { from: cursor.name, i: cursor.i };
        paintCursor();
        const n = pile(cursor.name).length - cursor.i;
        announce('Picked up ' + cardName(pile(cursor.name)[cursor.i]) + (n > 1 ? ' with ' + (n - 1) + ' more' : '') +
          '. Move to a pile and press Enter.');
        sfx.click();
      } else { sfx.no(); announce(describeCursor()); }
    }
    else if ((e.code === 'KeyZ' && (e.ctrlKey || e.metaKey)) || e.code === 'KeyU' || e.code === 'Backspace') { e.preventDefault(); selection = null; undo(); }
    else if (e.code === 'KeyH') { e.preventDefault(); showHint(); }
    else if (e.code === 'Space' || e.code === 'KeyD') { e.preventDefault(); selection = null; drawStock(); }
    else if (e.code === 'KeyN') { e.preventDefault(); confirmNew(); }
  });
  function press(btn, fn) { btn.addEventListener('click', e => { audio(); sfx.click(); btn.blur(); fn(e); }); }
  segBtns.forEach(b => press(b, () => { drawPref = Number(b.dataset.draw); store.set('draw', drawPref); paintMenu(); }));
  press(btnPlay, () => { if (store.get('save', null)) continueGame(); else startGame(drawPref); });
  press(btnNew, () => startGame(drawPref));
  press(btnUndo, undo);
  press(btnNewDeal, confirmNew);
  press(btnHint, showHint);
  press(btnPause, () => { if (screen === 'playing') pause(); else if (screen === 'paused') resume(); });
  press(btnSound, () => setSound(!soundOn));

  document.addEventListener('visibilitychange', () => { if (document.hidden) { pause(); save(); } });
  window.addEventListener('blur', () => { if (screen === 'playing') { pause(); save(); } });
  window.addEventListener('pagehide', () => save());
  let resizeT = 0;
  window.addEventListener('resize', () => {
    if (drag) { const d = drag; drag = null; d.ids.forEach(id => els[id].classList.remove('lift')); }
    layout(); els.forEach(e => e.classList.add('fly')); render();
    clearTimeout(resizeT); resizeT = setTimeout(() => els.forEach(e => e.classList.remove('fly')), 50);
  });
  window.addEventListener('pewplay-theme', () => render());

  // ── fullscreen: red button in the game, also in the menu ──
  // Safari iPhone has no element fullscreen: button hidden. If the
  // request is refused (iframe without allowfullscreen) it hides.
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    const el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', e => {
    e.currentTarget.blur(); sfx.click();
    try {
      let pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        const el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(() => btnFs.classList.add('hidden'));
    } catch (err) { btnFs.classList.add('hidden'); }
  });

  // ── arrangements for screenshots and tests (never touch saves or stats) ──
  function arrange(n) {
    suppressSave = true; selection = null; kbActive = false; cursor = { name: 't0', i: 0 };
    stopAuto(); stopWinAnim(); history = [];
    const mk = code => {
      const r = 'A23456789TJQK'.indexOf(code[0]) + 1, s = 'shdc'.indexOf(code[1]);
      return { id: s * 13 + r - 1, s, r, up: code[2] !== '-' };
    };
    const piles = list => list.map(codes => codes.map(mk));
    const rest = used => {
      const seen = new Set(used.flat().map(c => c.id)), out = [];
      for (let s = 0; s < 4; s++) for (let r = 1; r <= 13; r++)
        if (!seen.has(s * 13 + r - 1)) out.push({ id: s * 13 + r - 1, s, r, up: false });
      return out;
    };
    if (n === 4) {           // four Kings to send home (auto-finish, then the win panel)
      const found = [0, 1, 2, 3].map(s => { const f = []; for (let r = 1; r <= 12; r++) f.push({ id: s * 13 + r - 1, s, r, up: true }); return f; });
      G = { stock: [], waste: [], found, tab: piles([['Ks'], ['Kh'], ['Kd'], ['Kc'], [], [], []]),
            draw: 1, score: 700, moves: 96, time: 240, started: true, won: false };
    } else if (n === 5) {    // no useful moves: the hint must say so
      G = { stock: [], waste: [], found: [[], [], [], []],
            tab: piles([['2s'], ['4c'], ['6s'], ['8c'], ['Ts'], ['Qc'], ['3s']]),
            draw: 1, score: 0, moves: 40, time: 120, started: true, won: false };
    } else if (n === 2) {    // later game, dark screenshot
      const found = piles([['As', '2s', '3s', '4s', '5s'], ['Ah', '2h', '3h', '4h'], ['Ad', '2d', '3d'], ['Ac', '2c']]);
      const tab = piles([
        ['8c-', 'Ks', 'Qh', 'Jc', 'Td', '9s', '8h'],
        ['4d-', '7c-', 'Qd', 'Js', 'Th', '9c'],
        ['6h-', 'Kc'],
        ['8d-', '5h-', 'Jd', 'Tc', '9h'],
        ['7s-', '6d', '5c'],
        ['3c-', '8s', '7d', '6c'],
        ['Kh', 'Qc', 'Jh'],
      ]);
      const waste = piles([['7h']])[0];
      G = { stock: [], waste, found, tab, draw: 1, score: 380, moves: 57, time: 284, started: true, won: false };
      G.stock = rest([found.flat(), tab.flat(), waste]);
    } else {                 // 1: mid game, light · 3: draw 3 with the waste fanned
      const found = piles([['As', '2s'], ['Ah'], [], ['Ac']]);
      const tab = piles([
        ['9c-', 'Ks', 'Qh', 'Jc', 'Td'],
        ['4d-', '7d-', '8s', '7h', '6c'],
        ['5h-', 'Qd', 'Js'],
        ['Kh', 'Qc'],
        ['3d-', '9s-', '2c-', '5d', '4c', '3h'],
        ['9h', '8c'],
        ['6s-', 'Tc-', '6d', '5s'],
      ]);
      const waste = n === 3 ? piles([['4s', '9d', '7c']])[0] : piles([['4s']])[0];
      if (n === 3) tab[1][1] = mk('9d-');   // the 7 of diamonds is on the waste instead
      G = { stock: [], waste, found, tab, draw: n === 3 ? 3 : 1,
            score: n === 3 ? 90 : 145, moves: n === 3 ? 31 : 23, time: n === 3 ? 74 : 96,
            started: true, won: false };
      G.stock = rest([found.flat(), tab.flat(), waste]);
    }
    screen = 'playing';
    hidePanels();
    layout(); render(); updateHud();
    if (n === 3) showHint();
  }
  window.__solitario = {
    arrange,
    state: () => ({
      screen, draw: G.draw, score: G.score, moves: G.moves, time: Math.floor(G.time), won: G.won,
      stock: G.stock.length, waste: G.waste.length ? cardName(top(G.waste)) : null,
      found: G.found.map(f => f.length),
      tab: G.tab.map(t => t.map(c => (c.up ? '' : '-') + RANKS[c.r] + 'shdc'[c.s])),
      history: history.length, selection, cursor: { name: cursor.name, i: cursor.i },
      hint: findHint(), sr: srEl.textContent,
    }),
  };

  // ── start ─────────────────────────────────────────
  setSound(soundOn);
  buildBoard();
  newDeal(drawPref);
  layout();
  render();
  updateHud();
  openMenu();
  requestAnimationFrame(t => { lastT = t; tick(t); });
})();
