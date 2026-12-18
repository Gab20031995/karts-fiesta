// Control desde el teléfono: se conecta a la pantalla por WebRTC (PeerJS) y envía los mandos.
import { PEER_PREFIX, peerOptions } from './net.js';

const $ = (s) => document.querySelector(s);
const ICON = { turbo: '⚡', aceite: '🛢️', cohete: '🚀', escudo: '🛡️' };
const NAME = { turbo: 'Turbo', aceite: 'Aceite', cohete: 'Cohete', escudo: 'Escudo' };

const store = {
  get(k, d) { try { const v = localStorage.getItem('kf-' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('kf-' + k, JSON.stringify(v)); } catch { /* */ } },
};
// identificador de este teléfono para recuperar el lugar si se corta la conexión (por pestaña)
let token = sessionStorage.getItem('kf-token');
if (!token) { token = Math.random().toString(36).slice(2) + Date.now().toString(36); sessionStorage.setItem('kf-token', token); }

const settings = { tilt: store.get('tilt', false), invert: store.get('invert', false), auto: store.get('auto', false), vib: store.get('vib', true) };

let peer = null, conn = null, room = null, me = null, phase = 'join', wantConnected = false, leader = false;

// ---------- pantallas ----------
function show(id) {
  for (const s of ['join', 'wait', 'pad', 'res']) $('#' + s).classList.toggle('hidden', s !== id);
}

const params = new URLSearchParams(location.search);
$('#room').value = (params.get('sala') || store.get('room', '') || '').toUpperCase();
$('#name').value = store.get('name', '');

$('#joinbtn').addEventListener('click', () => {
  const r = $('#room').value.trim().toUpperCase();
  if (r.length !== 4) { setJoinStatus('Escribe el código de 4 letras que aparece en la pantalla.', true); return; }
  store.set('name', $('#name').value.trim()); store.set('room', r);
  room = r;
  goFullscreen();
  requestWakeLock();
  if (settings.tilt) enableTilt();
  connect();
});

function setJoinStatus(t, err) { const s = $('#joinstatus'); s.textContent = t; s.classList.toggle('err', !!err); }

function goFullscreen() {
  const el = document.documentElement;
  const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : (el.webkitRequestFullscreen && el.webkitRequestFullscreen());
  if (p && p.then) p.then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
}

let wakeLock = null;
async function requestWakeLock() {
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch { /* */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (wantConnected) requestWakeLock();
    if (wantConnected && (!conn || !conn.open)) connect();
  }
});

// ---------- conexión ----------
function connect() {
  wantConnected = true;
  $('#joinbtn').disabled = true;
  if (phase === 'join') setJoinStatus('Conectando…');
  if (!peer || peer.destroyed) {
    peer = new Peer(undefined, peerOptions());
    peer.on('open', () => openConn());
    peer.on('error', (e) => {
      if (e.type === 'peer-unavailable') {
        if (phase === 'join') { setJoinStatus('No encontré la sala ' + room + '. Revisa el código en la pantalla.', true); $('#joinbtn').disabled = false; wantConnected = false; }
        else retrySoon();
        return;
      }
      if (phase === 'join') { setJoinStatus('Error de conexión (' + e.type + '). Intenta de nuevo.', true); $('#joinbtn').disabled = false; }
      else retrySoon();
    });
    peer.on('disconnected', () => { if (wantConnected) setTimeout(() => { if (peer && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 1000); });
  } else if (peer.open) openConn();
  else if (peer.disconnected) peer.reconnect();
}

let retryT = null;
function retrySoon() {
  clearTimeout(retryT);
  retryT = setTimeout(() => { if (wantConnected && (!conn || !conn.open)) connect(); }, 2000);
}

function openConn() {
  if (conn) { try { conn.close(); } catch { /* */ } }
  const c = peer.connect(PEER_PREFIX + room, { reliable: true, serialization: 'json' });
  conn = c;
  const timeout = setTimeout(() => { if (!c.open && conn === c) { if (phase === 'join') { setJoinStatus('La pantalla no responde. ¿Está abierta la sala ' + room + '?', true); $('#joinbtn').disabled = false; } else retrySoon(); } }, 12000);
  c.on('open', () => {
    clearTimeout(timeout);
    $('#conn').classList.add('hidden');
    c.send({ t: 'join', name: $('#name').value.trim(), token });
  });
  c.on('data', onData);
  c.on('close', () => {
    if (conn !== c) return;
    if (wantConnected && phase !== 'join') { $('#conn').classList.remove('hidden'); retrySoon(); }
  });
  c.on('error', () => { if (conn === c && phase !== 'join') retrySoon(); });
}

function send(msg) { if (conn && conn.open) { try { conn.send(msg); } catch { /* */ } } }

function onData(d) {
  if (!d || typeof d !== 'object') return;
  switch (d.t) {
    case 'welcome':
      me = d;
      document.documentElement.style.setProperty('--me', d.color);
      $('#me').style.background = d.color;
      $('#me').innerHTML = '';
      $('#me').append(document.createTextNode(d.name));
      { const s = document.createElement('small'); s.textContent = 'Jugador ' + (d.slot + 1) + ' · kart ' + d.colorName.toLowerCase(); $('#me').append(s); }
      if (phase === 'join') { phase = 'wait'; show('wait'); }
      break;
    case 'lobby':
      leader = !!d.leader;
      $('#plist').innerHTML = '';
      for (const p of d.players) {
        const el = document.createElement('div');
        const dot = document.createElement('i'); dot.style.background = p.color;
        el.append(dot, document.createTextNode(p.name)); $('#plist').append(el);
      }
      $('#tname').textContent = d.track + ' · ' + d.laps + ' vueltas';
      $('#leaderbox').classList.toggle('hidden', !leader);
      $('#waitmsg').classList.toggle('hidden', leader);
      $('#resleader').classList.toggle('hidden', !leader);
      $('#reswait').classList.toggle('hidden', leader);
      if (d.mode === 'lobby' && phase !== 'join' && phase !== 'wait') { phase = 'wait'; show('wait'); }
      break;
    case 'phase':
      if (d.phase === 'race') { phase = 'race'; show('pad'); setItem(null); $('#hudmsg').textContent = ''; }
      else if (d.phase === 'lobby') { phase = 'wait'; show('wait'); }
      break;
    case 'hud':
      $('#hudpos').textContent = d.rank + 'º/' + d.n;
      $('#hudlap').textContent = 'Vuelta ' + d.lap + '/' + d.laps;
      setItem(d.item);
      break;
    case 'item':
      setItem(d.item);
      if (d.item) vibrate(30);
      break;
    case 'hit':
      vibrate([80, 40, 160]);
      $('#pad').classList.remove('hit'); void $('#pad').offsetWidth; $('#pad').classList.add('hit');
      break;
    case 'finish':
      $('#hudmsg').textContent = '¡Llegaste ' + d.place + 'º!';
      vibrate([60, 60, 60, 60, 200]);
      break;
    case 'results':
      phase = 'res'; show('res');
      renderResults(d.list, d.slot);
      break;
    case 'full': setJoinStatus('La sala está llena (máximo 4 jugadores).', true); wantConnected = false; $('#joinbtn').disabled = false; break;
    case 'busy': setJoinStatus('Hay una carrera en curso. Espera a que termine e intenta de nuevo.', true); wantConnected = false; $('#joinbtn').disabled = false; break;
    case 'kicked': wantConnected = false; phase = 'join'; show('join'); setJoinStatus('Te quitaron de la sala.', true); $('#joinbtn').disabled = false; break;
  }
}

function renderResults(list, slot) {
  const ol = $('#reslist'); ol.innerHTML = '';
  let mine = null;
  for (const r of list || []) {
    const li = document.createElement('li');
    if (r.id === slot) { li.className = 'mine'; mine = r; }
    const b = document.createElement('b'); b.textContent = r.rank + 'º';
    const i = document.createElement('i'); i.style.background = r.color;
    li.append(b, i, document.createTextNode(r.name + (r.bot ? ' (bot)' : '')));
    ol.append(li);
  }
  $('#resplace').textContent = mine ? (mine.rank === 1 ? '🏆 ¡1º!' : '🏁 ' + mine.rank + 'º') : '🏁';
}

function vibrate(p) { if (settings.vib && navigator.vibrate) { try { navigator.vibrate(p); } catch { /* */ } } }

let currentItem = null;
function setItem(it) {
  currentItem = it || null;
  $('#itemicon').textContent = it ? ICON[it] || '?' : '';
  $('#itembtn').classList.toggle('has', !!it);
  $('#itembtn').querySelector('small').textContent = it ? NAME[it] : 'OBJETO';
}

// botones de la sala y resultados
$('#startbtn').addEventListener('click', () => send({ t: 'start' }));
$('#tprev').addEventListener('click', () => send({ t: 'track', dir: -1 }));
$('#tnext').addEventListener('click', () => send({ t: 'track', dir: 1 }));
$('#againbtn').addEventListener('click', () => send({ t: 'again' }));
$('#lobbybtn').addEventListener('click', () => send({ t: 'lobby' }));

// ---------- mandos táctiles (multitáctil) ----------
const pointers = new Map(); // pointerId -> clave del botón
const pressed = new Set();
const pad = $('#pad');

function keyAt(x, y) {
  const el = document.elementFromPoint(x, y);
  const b = el && el.closest && el.closest('[data-k]');
  return b ? b.dataset.k : null;
}
function recompute() {
  const now = new Set(pointers.values());
  now.delete(null);
  if (now.has('item') && !pressed.has('item')) { send({ t: 'item' }); if (currentItem) vibrate(20); }
  pressed.clear(); now.forEach((k) => pressed.add(k));
  document.querySelectorAll('#pad [data-k]').forEach((b) => b.classList.toggle('on', pressed.has(b.dataset.k)));
  sendInput();
}
pad.addEventListener('pointerdown', (e) => {
  if (e.target.closest('.settings') || e.target.closest('.gear')) return;
  e.preventDefault();
  pointers.set(e.pointerId, keyAt(e.clientX, e.clientY));
  recompute();
});
pad.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  const k = keyAt(e.clientX, e.clientY);
  // el botón de objeto no se activa deslizando
  if (k !== pointers.get(e.pointerId) && k !== 'item') { pointers.set(e.pointerId, k); recompute(); }
});
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  pad.addEventListener(ev, (e) => { if (pointers.delete(e.pointerId)) recompute(); });
}
pad.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- inclinación ----------
let tiltSteer = 0, tiltOn = false;
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function onMotion(e) {
  const g = e.accelerationIncludingGravity; if (!g || g.x === null) return;
  const mag = Math.hypot(g.x, g.y, g.z) || 9.8;
  const ang = (screen.orientation && screen.orientation.angle) ?? window.orientation ?? 0;
  // componente de la gravedad sobre el eje horizontal de la pantalla
  let h;
  if (ang === 90) h = -g.y; else if (ang === 270 || ang === -90) h = g.y; else if (ang === 180) h = -g.x; else h = g.x;
  let v = -(h / mag);
  if (isIOS) v = -v;
  if (settings.invert) v = -v;
  v *= 2.4;
  if (Math.abs(v) < 0.06) v = 0;
  tiltSteer = Math.max(-1, Math.min(1, v));
  $('#wheel').style.transform = `rotate(${tiltSteer * 70}deg)`;
}
async function enableTilt() {
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      const r = await DeviceMotionEvent.requestPermission();
      if (r !== 'granted') { settings.tilt = false; $('#opt-tilt').checked = false; applySettings(); return; }
    }
  } catch { /* */ }
  if (!tiltOn) { window.addEventListener('devicemotion', onMotion); tiltOn = true; }
}

// ---------- ajustes ----------
function applySettings() {
  $('#steerbtns').classList.toggle('hidden', settings.tilt);
  $('#tiltbox').classList.toggle('hidden', !settings.tilt);
  $('#gasbtn').textContent = settings.auto ? 'AUTO ✓' : 'ACELERAR';
  for (const k of Object.keys(settings)) store.set(k, settings[k]);
}
for (const k of ['tilt', 'invert', 'auto', 'vib']) {
  const el = $('#opt-' + k); el.checked = settings[k];
  el.addEventListener('change', () => { settings[k] = el.checked; if (k === 'tilt' && el.checked) enableTilt(); applySettings(); });
}
$('#settingsbtn').addEventListener('click', () => $('#settings').classList.remove('hidden'));
$('#closesettings').addEventListener('click', () => $('#settings').classList.add('hidden'));
applySettings();

// ---------- envío de mandos ----------
let lastSent = '', lastTime = 0;
function currentInput() {
  let s = 0;
  if (settings.tilt) s = tiltSteer;
  else s = (pressed.has('right') ? 1 : 0) - (pressed.has('left') ? 1 : 0);
  const b = pressed.has('brake') ? 1 : 0;
  const g = b ? 0 : (settings.auto || pressed.has('gas') ? 1 : 0);
  return { t: 'in', s: Math.round(s * 100) / 100, g, b };
}
function sendInput(force) {
  if (phase !== 'race') return;
  const inp = currentInput();
  const key = inp.s + '|' + inp.g + '|' + inp.b;
  const now = performance.now();
  if (force || key !== lastSent || now - lastTime > 250) { send(inp); lastSent = key; lastTime = now; }
}
setInterval(() => sendInput(false), 50);
