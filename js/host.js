// Pantalla principal (anfitrión): sala, conexión con los teléfonos y carrera en pantalla dividida.
import * as THREE from '../lib/three.module.min.js';
import { TRACKS } from './tracks.js';
import { Track, Race, ChaseCam, ITEM_ICON } from './game.js';
import { PEER_PREFIX, COLORS, makeCode, peerOptions, LOCAL_PEER } from './net.js';

const $ = (s) => document.querySelector(s);
const MAX_PLAYERS = 4;
const STEP = 1 / 60;

// ---------- estado ----------
const options = { track: 0, laps: 3, bots: true };
const slots = [null, null, null, null];
let race = null;          // carrera real
let demo = null;          // carrera de demostración en la sala
let mode = 'lobby';       // lobby | race | results
let lastResults = null;

// ---------- three.js ----------
const canvas = $('#view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
const scene = new THREE.Scene();
const hemi = new THREE.HemisphereLight(0xffffff, 0x445533, 1.6);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(80, 140, 40);
scene.add(sun);
const overviewCam = new THREE.PerspectiveCamera(50, 1, 1, 3000);
const fog = new THREE.Fog(0xffffff, 140, 520);

const trackCache = {};
let track = null;
function setTrack(i) {
  const def = TRACKS[i];
  if (track) scene.remove(track.group);
  track = trackCache[def.id] || (trackCache[def.id] = new Track(def));
  scene.add(track.group);
  scene.background = new THREE.Color(def.sky);
  fog.color.set(def.fog);
  hemi.groundColor.set(def.ground);
  buildMinimap();
}

function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  layoutHud();
}
window.addEventListener('resize', resize);

// ---------- sonido ----------
let actx = null;
function audio() {
  if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } }
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
function beep(freq, dur = 0.15, type = 'square', vol = 0.12) {
  const a = audio(); if (!a) return;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, a.currentTime); g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + dur);
  o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + dur);
}
window.addEventListener('pointerdown', audio);
window.addEventListener('keydown', audio);

// ---------- red (PeerJS) ----------
let peer = null;
let roomCode = sessionStorage.getItem('kf-room') || makeCode();

function controllerUrl() {
  const u = new URL('control.html', location.href);
  u.search = '?sala=' + roomCode + (LOCAL_PEER ? '&kfpeer=' + LOCAL_PEER : '');
  u.hash = '';
  return u.toString();
}

function showJoinInfo() {
  $('#code').textContent = roomCode;
  const url = controllerUrl();
  $('#joinurl').textContent = url.replace(/^https?:\/\//, '');
  const qr = qrcode(0, 'M');
  qr.addData(url); qr.make();
  $('#qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
}

function startPeer() {
  const ns = $('#netstatus');
  ns.textContent = 'Conectando con el servidor…'; ns.classList.remove('err');
  peer = new Peer(PEER_PREFIX + roomCode, peerOptions());
  peer.on('open', () => {
    sessionStorage.setItem('kf-room', roomCode);
    showJoinInfo();
    ns.textContent = 'Listo. Esperando jugadores.';
  });
  peer.on('connection', onConnection);
  peer.on('disconnected', () => { ns.textContent = 'Reconectando…'; setTimeout(() => { if (peer && !peer.destroyed) peer.reconnect(); }, 1000); });
  peer.on('error', (e) => {
    if (e.type === 'unavailable-id') { peer.destroy(); roomCode = makeCode(); startPeer(); return; }
    if (e.type === 'peer-unavailable') return;
    console.warn('peer error', e.type, e);
    ns.textContent = 'Problema de conexión (' + e.type + '). Reintentando…'; ns.classList.add('err');
    if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) {
      setTimeout(() => { if (peer.destroyed || peer.disconnected) { peer.destroy(); startPeer(); } }, 3000);
    }
  });
}

function send(p, msg) { if (p && p.conn && p.conn.open) { try { p.conn.send(msg); } catch { /* ignorar */ } } }
function broadcast(msg) { slots.forEach((p) => send(p, msg)); }

function onConnection(conn) {
  let player = null;
  conn.on('data', (d) => {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'join') {
      const token = String(d.token || '').slice(0, 40);
      const name = String(d.name || '').trim().slice(0, 12) || null;
      // ¿reconexión?
      let p = slots.find((s) => s && s.kind === 'phone' && s.token === token && token);
      if (p) {
        if (p.conn && p.conn !== conn) { try { p.conn.close(); } catch { /* */ } }
        p.conn = conn; p.connected = true; if (name) p.name = name;
        const k = race && race.kart(p.slot); if (k) { k.auto = false; k.name = p.name; }
      } else {
        if (mode !== 'lobby') { conn.send({ t: 'busy' }); setTimeout(() => conn.close(), 500); return; }
        const free = slots.findIndex((s) => !s);
        if (free < 0) { conn.send({ t: 'full' }); setTimeout(() => conn.close(), 500); return; }
        p = { slot: free, name: name || COLORS[free].name, color: COLORS[free].hex, kind: 'phone', conn, token, input: { s: 0, g: 0, b: 0 }, connected: true };
        slots[free] = p;
        beep(880, 0.1, 'triangle');
      }
      player = p;
      send(p, { t: 'welcome', slot: p.slot, name: p.name, color: p.color, colorName: COLORS[p.slot].name });
      if (mode === 'race') send(p, { t: 'phase', phase: 'race' });
      if (mode === 'results') send(p, { t: 'results', list: lastResults, slot: p.slot });
      refreshLobby();
      return;
    }
    if (!player || slots[player.slot] !== player) return;
    switch (d.t) {
      case 'in':
        player.input.s = clampNum(d.s, -1, 1); player.input.g = clampNum(d.g, 0, 1); player.input.b = d.b ? 1 : 0;
        if (race) { const k = race.kart(player.slot); if (k) k.input = player.input; }
        break;
      case 'item': if (race) race.useItem(player.slot); break;
      case 'start': if (isLeader(player) && mode === 'lobby') startRace(); break;
      case 'again': if (isLeader(player) && mode === 'results') startRace(); break;
      case 'lobby': if (isLeader(player) && mode === 'results') toLobby(); break;
      case 'track': if (isLeader(player) && mode === 'lobby') cycleTrack(d.dir || 1); break;
      case 'name': player.name = String(d.name || '').trim().slice(0, 12) || player.name; refreshLobby(); break;
      case 'ping': send(player, { t: 'pong', ts: d.ts }); break;
    }
  });
  conn.on('close', () => {
    if (!player || slots[player.slot] !== player || player.conn !== conn) return;
    player.connected = false;
    if (mode === 'lobby') { slots[player.slot] = null; }
    else if (race) { const k = race.kart(player.slot); if (k) { k.auto = true; } }
    refreshLobby();
  });
}

function clampNum(v, a, b) { v = Number(v); if (!isFinite(v)) return 0; return Math.max(a, Math.min(b, v)); }
function leader() { return slots.find((s) => s && (s.kind === 'kbd' || s.connected)) || null; }
function isLeader(p) { return leader() === p; }

// ---------- teclado ----------
const KEYSETS = [
  { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', item: 'Space', label: 'Flechas' },
  { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', item: 'KeyQ', label: 'WASD' },
];
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  keys.add(e.code);
  for (const p of slots) {
    if (p && p.kind === 'kbd' && KEYSETS[p.keyset].item === e.code && race) race.useItem(p.slot);
  }
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code) && mode === 'race') e.preventDefault();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());
function readKeyboard() {
  for (const p of slots) {
    if (!p || p.kind !== 'kbd') continue;
    const ks = KEYSETS[p.keyset];
    p.input.s = (keys.has(ks.right) ? 1 : 0) - (keys.has(ks.left) ? 1 : 0);
    p.input.g = keys.has(ks.up) ? 1 : 0;
    p.input.b = keys.has(ks.down) ? 1 : 0;
  }
}
$('#add-kbd').addEventListener('click', () => {
  const used = slots.filter((s) => s && s.kind === 'kbd').map((s) => s.keyset);
  const ks = [0, 1].find((k) => !used.includes(k));
  const free = slots.findIndex((s) => !s);
  if (ks === undefined || free < 0) return;
  slots[free] = { slot: free, name: COLORS[free].name, color: COLORS[free].hex, kind: 'kbd', keyset: ks, input: { s: 0, g: 0, b: 0 }, connected: true };
  refreshLobby();
});

// ---------- sala ----------
function refreshLobby() {
  const box = $('#slots'); box.innerHTML = '';
  slots.forEach((p, i) => {
    const d = document.createElement('div');
    d.className = 'slot' + (p ? ' on' : '');
    const c = COLORS[i];
    if (p) {
      const sub = p.kind === 'kbd' ? 'Teclado (' + KEYSETS[p.keyset].label + ')' : (p.connected ? 'Teléfono conectado' : 'Desconectado…');
      d.innerHTML = `<div class="dot" style="background:${c.hex}"></div><div><div class="nm"></div><div class="sub">J${i + 1} · ${sub}${isLeader(p) ? ' · líder' : ''}</div></div><button class="kick" title="Quitar">✕</button>`;
      d.querySelector('.nm').textContent = p.name;
      d.querySelector('.kick').addEventListener('click', () => {
        if (mode !== 'lobby') return;
        send(p, { t: 'kicked' }); if (p.conn) setTimeout(() => p.conn.close(), 300);
        slots[i] = null; refreshLobby();
      });
    } else {
      d.innerHTML = `<div class="dot" style="background:${c.hex};opacity:.3"></div><div><div class="nm" style="opacity:.5">Libre</div><div class="sub">J${i + 1} · esperando…</div></div>`;
    }
    box.appendChild(d);
  });
  const n = slots.filter(Boolean).length;
  $('#start').disabled = n === 0;
  $('#opt-track').textContent = TRACKS[options.track].name + ' ▸';
  $('#opt-laps').textContent = options.laps + ' ▸';
  $('#opt-bots').textContent = options.bots ? 'Sí ▸' : 'No ▸';
  const ld = leader();
  slots.forEach((p) => send(p, {
    t: 'lobby', leader: p === ld, mode, track: TRACKS[options.track].name, laps: options.laps,
    players: slots.filter(Boolean).map((q) => ({ slot: q.slot, name: q.name, color: q.color })),
  }));
}

function cycleTrack(dir = 1) {
  options.track = (options.track + dir + TRACKS.length) % TRACKS.length;
  setTrack(options.track);
  startDemo();
  refreshLobby();
}
$('#opt-track').addEventListener('click', () => cycleTrack(1));
$('#opt-laps').addEventListener('click', () => { options.laps = options.laps >= 5 ? 1 : options.laps + 1; refreshLobby(); });
$('#opt-bots').addEventListener('click', () => { options.bots = !options.bots; refreshLobby(); });
$('#start').addEventListener('click', () => startRace());
$('#again').addEventListener('click', () => startRace());
$('#tolobby').addEventListener('click', () => toLobby());
$('#fs').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.();
});

// ---------- carrera ----------
const BOT_NAMES = ['Chispa', 'Tornillo', 'Pimienta', 'Bólido'];
let viewports = [];   // { kartId, cam, rect:{x,y,w,h} } ; kartId null = vista general

function startDemo() {
  if (demo) demo.dispose();
  demo = new Race(scene, track, COLORS.map((c, i) => ({ id: 'd' + i, name: BOT_NAMES[i], color: c.hex, bot: true })), 99);
  demo.phase = 'race';
  demo.karts.forEach((k) => { k.skill = 0.75 + Math.random() * 0.15; });
}

function startRace() {
  const humans = slots.filter(Boolean);
  if (!humans.length) return;
  audio();
  if (demo) { demo.dispose(); demo = null; }
  if (race) race.dispose();
  const entrants = humans.map((p) => ({ id: p.slot, name: p.name, color: p.color, bot: false }));
  if (options.bots) {
    for (let i = 0; i < MAX_PLAYERS; i++) if (!slots[i]) entrants.push({ id: 'b' + i, name: BOT_NAMES[i], color: COLORS[i].hex, bot: true });
  }
  // orden de salida aleatorio
  for (let i = entrants.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [entrants[i], entrants[j]] = [entrants[j], entrants[i]]; }
  race = new Race(scene, track, entrants, options.laps, onRaceEvent);
  for (const p of humans) { const k = race.kart(p.slot); k.input = p.input; k.auto = p.kind === 'phone' && !p.connected; }
  viewports = humans.map((p) => ({ kartId: p.slot, cam: new ChaseCam() }));
  if (viewports.length === 3) viewports.push({ kartId: null, cam: null });
  mode = 'race';
  $('#lobby').classList.add('hidden');
  $('#results').classList.add('hidden');
  $('#timer').classList.remove('hidden');
  $('#minimap').classList.remove('hidden');
  $('#fs').classList.add('hidden');
  buildHud();
  layoutHud();
  broadcast({ t: 'phase', phase: 'race' });
  refreshLobby();
}

function toLobby() {
  if (race) { race.dispose(); race = null; }
  mode = 'lobby';
  // los jugadores desconectados dejan su lugar
  slots.forEach((p, i) => { if (p && p.kind === 'phone' && !p.connected) slots[i] = null; });
  viewports = [];
  $('#hud').innerHTML = '';
  $('#results').classList.add('hidden');
  $('#lobby').classList.remove('hidden');
  $('#timer').classList.add('hidden');
  $('#minimap').classList.add('hidden');
  $('#fs').classList.remove('hidden');
  startDemo();
  broadcast({ t: 'phase', phase: 'lobby' });
  refreshLobby();
}

function bigText(txt, color) {
  const el = $('#bigtext');
  el.textContent = txt; el.style.color = color || '#ffd84d';
  el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
}

function vpFor(kart) { return viewports.find((v) => v.kartId === kart.id); }
function flash(kart, txt, ms = 1200) {
  const v = vpFor(kart); if (!v || !v.el) return;
  const m = v.el.querySelector('.msg'); m.textContent = txt; m.classList.add('show');
  clearTimeout(v.msgT); v.msgT = setTimeout(() => m.classList.remove('show'), ms);
}

function onRaceEvent(type, k, data) {
  const p = k && typeof k.id === 'number' ? slots[k.id] : null;
  switch (type) {
    case 'count':
      if (data > 0) { bigText(String(data)); beep(440, 0.25); }
      break;
    case 'go': bigText('¡YA!', '#4dff9a'); beep(880, 0.5); break;
    case 'lap':
      if (p) { flash(k, data === race.laps ? '¡Última vuelta!' : 'Vuelta ' + data); beep(660, 0.12, 'triangle'); }
      break;
    case 'finish':
      if (p) { flash(k, '¡Meta! ' + k.place + 'º', 100000); send(p, { t: 'finish', place: k.place }); beep(988, 0.4, 'triangle'); }
      break;
    case 'item': if (p) { send(p, { t: 'item', item: data }); beep(1200, 0.06, 'sine', 0.08); } break;
    case 'hit': if (p) { send(p, { t: 'hit' }); flash(k, '¡Ay!', 900); } beep(120, 0.3, 'sawtooth', 0.1); break;
    case 'block': if (p) flash(k, '¡Bloqueado!', 900); break;
    case 'use': if (p) send(p, { t: 'item', item: null }); break;
    case 'done': showResults(data); break;
  }
}

function fmtTime(t) {
  if (t == null) return '—';
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(2);
}

function showResults(list) {
  lastResults = list.map((r) => ({ ...r, time: r.time }));
  mode = 'results';
  const ol = $('#podium'); ol.innerHTML = '';
  for (const r of list) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="p">${r.rank}º</span><span class="dot" style="background:${r.color}"></span><span class="n"></span><span class="t">${fmtTime(r.time)}</span>`;
    li.querySelector('.n').textContent = r.name + (r.bot ? ' (bot)' : '');
    ol.appendChild(li);
  }
  setTimeout(() => {
    if (mode !== 'results') return;
    $('#results').classList.remove('hidden');
    $('#timer').classList.add('hidden');
  }, 2500);
  slots.forEach((p) => send(p, { t: 'results', list: lastResults, slot: p && p.slot }));
  refreshLobby();
}

// ---------- HUD y pantalla dividida ----------
function rectsFor(n) {
  if (n <= 1) return [{ x: 0, y: 0, w: 1, h: 1 }];
  if (n === 2) return [{ x: 0, y: 0, w: 0.5, h: 1 }, { x: 0.5, y: 0, w: 0.5, h: 1 }];
  return [{ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0.5, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }];
}

function buildHud() {
  const hud = $('#hud'); hud.innerHTML = '';
  const rects = rectsFor(viewports.length);
  viewports.forEach((v, i) => {
    v.rect = rects[i];
    const el = document.createElement('div'); el.className = 'vp' + (v.rect.x >= 0.5 ? ' right' : '');
    if (v.kartId !== null) {
      const k = race.kart(v.kartId);
      el.innerHTML = `<div class="top"><div class="item"></div><div class="lap"></div></div><div class="bottom"><div class="who"></div><div class="pos"></div></div><div class="msg"></div>`;
      el.querySelector('.who').textContent = k.name;
      el.querySelector('.who').style.background = k.color;
    }
    hud.appendChild(el); v.el = el;
  });
}

function layoutHud() {
  for (const v of viewports) {
    if (!v.el) continue;
    Object.assign(v.el.style, { left: v.rect.x * 100 + '%', top: v.rect.y * 100 + '%', width: v.rect.w * 100 + '%', height: v.rect.h * 100 + '%' });
  }
  // minimapa y cronómetro en las zonas libres (bordes interiores de la pantalla dividida)
  const mm = $('#minimap'), tm = $('#timer');
  const n = viewports.length, H = window.innerHeight;
  let size = Math.round(Math.min(H * 0.26, 240));
  let cx = '50%', cy = '50%';
  if (n === 1) { cx = (window.innerWidth - size / 2 - 16) + 'px'; cy = (H - size / 2 - 16) + 'px'; }
  if (n === 3) { size = Math.round(H * 0.36); cx = '75%'; cy = '75%'; }
  Object.assign(mm.style, { width: size + 'px', height: size + 'px', left: cx, top: cy, transform: 'translate(-50%,-50%)', bottom: 'auto' });
  if (n === 1) Object.assign(tm.style, { left: '50%', top: '8px' });
  else if (n === 3) Object.assign(tm.style, { left: '75%', top: 'calc(50% + 8px)' });
  else Object.assign(tm.style, { left: '50%', top: `calc(50% - ${size / 2 + 44}px)` });
}

const ordinal = (n) => `${n}<sup>º</sup>`;
let hudTimer = 0;
function updateHud(dt) {
  if (!race) return;
  for (const v of viewports) {
    if (v.kartId === null) continue;
    const k = race.kart(v.kartId), el = v.el;
    el.querySelector('.pos').innerHTML = ordinal(k.rank) + `<span style="font-size:.4em;opacity:.7">/${race.karts.length}</span>`;
    el.querySelector('.lap').textContent = 'Vuelta ' + Math.max(1, Math.min(k.lap, race.laps)) + '/' + race.laps;
    el.querySelector('.item').textContent = k.item ? ITEM_ICON[k.item] : '';
  }
  $('#timer').textContent = fmtTime(race.time);
  hudTimer -= dt;
  if (hudTimer <= 0) {
    hudTimer = 0.25;
    for (const p of slots) {
      if (!p || p.kind !== 'phone') continue;
      const k = race.kart(p.slot); if (!k) continue;
      send(p, { t: 'hud', rank: k.rank, n: race.karts.length, lap: Math.max(1, Math.min(k.lap, race.laps)), laps: race.laps, item: k.item, finished: k.finished });
    }
  }
  drawMinimap();
}

// minimapa
let mmPath = null, mmXf = null;
function buildMinimap() {
  const b = track.bounds, W = 220, pad = 18;
  const sc = Math.min((W - pad * 2) / (b.maxx - b.minx), (W - pad * 2) / (b.maxz - b.minz));
  const ox = (W - (b.maxx - b.minx) * sc) / 2, oz = (W - (b.maxz - b.minz) * sc) / 2;
  // vista desde arriba: +x a la derecha y -z arriba, igual que la cámara general
  mmXf = (x, z) => [ox + (x - b.minx) * sc, oz + (z - b.minz) * sc];
  mmPath = new Path2D();
  for (let i = 0; i <= track.N; i += 2) { const [x, y] = mmXf(track.px[i % track.N], track.pz[i % track.N]); i ? mmPath.lineTo(x, y) : mmPath.moveTo(x, y); }
  mmPath.closePath();
}
function drawMinimap() {
  const c = $('#minimap').getContext('2d');
  c.clearRect(0, 0, 220, 220);
  c.lineJoin = 'round';
  c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 9; c.stroke(mmPath);
  c.strokeStyle = 'rgba(60,60,70,.95)'; c.lineWidth = 5; c.stroke(mmPath);
  const [sx, sy] = mmXf(track.px[0], track.pz[0]);
  c.fillStyle = '#fff'; c.fillRect(sx - 4, sy - 4, 8, 8);
  const ks = [...race.karts].sort((a, b) => (a.bot ? 0 : 1) - (b.bot ? 0 : 1));
  for (const k of ks) {
    const [x, y] = mmXf(k.x, k.z);
    c.beginPath(); c.arc(x, y, k.bot ? 5 : 8, 0, Math.PI * 2);
    c.fillStyle = k.color; c.fill();
    c.lineWidth = k.bot ? 1.5 : 3; c.strokeStyle = k.bot ? '#222' : '#fff'; c.stroke();
  }
}

// ---------- bucle principal ----------
let acc = 0, last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.1, (now - last) / 1000); last = now;
  readKeyboard();
  acc += dt;
  const active = race || demo;
  while (acc >= STEP) {
    if (race) race.step(STEP);
    else if (demo) demo.step(STEP);
    acc -= STEP;
  }
  render(dt, active);
  if (race) updateHud(dt);
}

const tmpV = new THREE.Vector3();
function placeOverview(cam, aspect, t) {
  const b = track.bounds;
  const cx = (b.minx + b.maxx) / 2, cz = (b.minz + b.maxz) / 2;
  const span = Math.max(b.maxx - b.minx, (b.maxz - b.minz) * aspect) * 0.62 + 40;
  cam.aspect = aspect; cam.fov = 50; cam.updateProjectionMatrix();
  const dist = span / Math.tan(THREE.MathUtils.degToRad(25)) / Math.max(1, aspect) * 1.05;
  if (t === undefined) { cam.position.set(cx, dist, cz + 0.01); cam.up.set(0, 0, -1); }
  else { const a = t * 0.05; cam.position.set(cx + Math.sin(a) * dist * 0.5, dist * 0.62, cz + Math.cos(a) * dist * 0.5); cam.up.set(0, 1, 0); }
  cam.lookAt(tmpV.set(cx, 0, cz));
}

function render(dt, active) {
  const W = window.innerWidth, H = window.innerHeight;
  if (!race) {
    scene.fog = null;
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, W, H);
    placeOverview(overviewCam, W / H, performance.now() / 1000);
    renderer.render(scene, overviewCam);
    return;
  }
  renderer.setScissorTest(true);
  for (const v of viewports) {
    const r = v.rect, x = Math.round(r.x * W), w = Math.round(r.w * W), h = Math.round(r.h * H), y = Math.round(H - (r.y * H) - h);
    renderer.setViewport(x, y, w, h); renderer.setScissor(x, y, w, h);
    if (v.kartId === null) {
      scene.fog = null;
      placeOverview(overviewCam, w / h);
      renderer.render(scene, overviewCam);
    } else {
      scene.fog = fog;
      const k = race.kart(v.kartId);
      if (v.cam.cam.aspect !== w / h) { v.cam.cam.aspect = w / h; v.cam.cam.updateProjectionMatrix(); }
      v.cam.update(k, dt);
      renderer.render(scene, v.cam.cam);
    }
  }
}

// ---------- inicio ----------
setTrack(options.track);
startDemo();
resize();
refreshLobby();
requestAnimationFrame(frame);
if (typeof Peer === 'undefined') { $('#netstatus').textContent = 'No se pudo cargar PeerJS.'; }
else startPeer();

// para pruebas automáticas
window.__kf = { get race() { return race; }, slots, startRace, toLobby, options };
