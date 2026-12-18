// Karts Fiesta: pista, karts, objetos y física arcade.
import * as THREE from '../lib/three.module.min.js';

export const ITEM_ICON = { turbo: '⚡', aceite: '🛢️', cohete: '🚀', escudo: '🛡️' };
export const ITEM_NAME = { turbo: 'Turbo', aceite: 'Aceite', cohete: 'Cohete', escudo: 'Escudo' };

const TRACK_SCALE = 1.3;
const SPACING = 1.5;
const WALL_EXTRA = 8;      // distancia del borde de la carretera al muro
const KART_R = 1.4;        // radio de colisión de un kart
const MAX_SPEED = 32;
const OFFROAD_SPEED = 14;
const BOOST_SPEED = 46;

// ---------- utilidades ----------
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapAngle = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

function mulberry(seed) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

function chaikin(pts, it) {
  for (let k = 0; k < it; k++) {
    const o = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      o.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]);
    }
    pts = o;
  }
  return pts;
}

function canvasTex(w, h, draw, repeat = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function noise(ctx, w, h, base, alt, n, size) {
  ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
  const r = mulberry(7);
  ctx.fillStyle = alt;
  for (let i = 0; i < n; i++) ctx.fillRect(r() * w, r() * h, size * (0.5 + r()), size * (0.5 + r()));
}

// ---------- pista ----------
export class Track {
  constructor(def) {
    this.def = def;
    this.halfW = def.halfWidth;
    const P = chaikin(def.points.map(([x, z]) => [x * TRACK_SCALE, z * TRACK_SCALE]), 2);
    const curve = new THREE.CatmullRomCurve3(P.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
    const len = curve.getLength();
    const N = Math.round(len / SPACING);
    const pts = curve.getSpacedPoints(N); pts.pop();
    this.N = N; this.spacing = len / N; this.length = len;
    this.px = new Float32Array(N); this.pz = new Float32Array(N);
    this.tx = new Float32Array(N); this.tz = new Float32Array(N);
    this.nx = new Float32Array(N); this.nz = new Float32Array(N);
    for (let i = 0; i < N; i++) { this.px[i] = pts[i].x; this.pz[i] = pts[i].z; }
    for (let i = 0; i < N; i++) {
      const a = (i - 1 + N) % N, b = (i + 1) % N;
      let tx = this.px[b] - this.px[a], tz = this.pz[b] - this.pz[a];
      const l = Math.hypot(tx, tz); tx /= l; tz /= l;
      this.tx[i] = tx; this.tz[i] = tz;
      // normal hacia la izquierda del sentido de la marcha
      this.nx[i] = tz; this.nz[i] = -tx;
    }
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (let i = 0; i < N; i++) { minx = Math.min(minx, this.px[i]); maxx = Math.max(maxx, this.px[i]); minz = Math.min(minz, this.pz[i]); maxz = Math.max(maxz, this.pz[i]); }
    this.bounds = { minx, maxx, minz, maxz };
    this.group = this.buildMeshes();
    this.itemSpots = [Math.floor(N * 0.18), Math.floor(N * 0.45), Math.floor(N * 0.72)];
  }

  heading(i) { return Math.atan2(this.tx[i], this.tz[i]); }

  // índice de muestra más cercano buscando cerca de "hint"
  nearest(x, z, hint) {
    const N = this.N;
    let best = -1, bd = 1e18;
    if (hint < 0) {
      for (let i = 0; i < N; i++) { const dx = x - this.px[i], dz = z - this.pz[i], d = dx * dx + dz * dz; if (d < bd) { bd = d; best = i; } }
      return best;
    }
    for (let k = -14; k <= 14; k++) {
      const i = (hint + k + N) % N;
      const dx = x - this.px[i], dz = z - this.pz[i], d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  // punto a lo largo de la pista (s en unidades de distancia) con desplazamiento lateral
  pointAt(s, lat, out) {
    const N = this.N;
    let f = s / this.spacing; f = ((f % N) + N) % N;
    const i = Math.floor(f), j = (i + 1) % N, t = f - i;
    out.x = this.px[i] + (this.px[j] - this.px[i]) * t + this.nx[i] * lat;
    out.z = this.pz[i] + (this.pz[j] - this.pz[i]) * t + this.nz[i] * lat;
    out.i = i;
    return out;
  }

  ribbon(offA, offB, y, vLen) {
    const N = this.N, pos = [], uv = [], idx = [];
    let v = 0;
    for (let i = 0; i <= N; i++) {
      const k = i % N;
      pos.push(this.px[k] + this.nx[k] * offA, y, this.pz[k] + this.nz[k] * offA,
        this.px[k] + this.nx[k] * offB, y, this.pz[k] + this.nz[k] * offB);
      uv.push(0, v, 1, v);
      v += this.spacing / vLen;
    }
    for (let i = 0; i < N; i++) { const a = 2 * i; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  }

  wall(off, h, vLen) {
    const N = this.N, pos = [], uv = [], idx = [];
    let v = 0;
    for (let i = 0; i <= N; i++) {
      const k = i % N, x = this.px[k] + this.nx[k] * off, z = this.pz[k] + this.nz[k] * off;
      pos.push(x, 0, z, x, h, z); uv.push(v, 0, v, 1); v += this.spacing / vLen;
    }
    for (let i = 0; i < N; i++) { const a = 2 * i; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  }

  buildMeshes() {
    const d = this.def, g = new THREE.Group(), hw = this.halfW;
    // suelo
    const groundTex = canvasTex(256, 256, (c, w, h) => noise(c, w, h, d.ground, d.ground2, 900, 6));
    groundTex.repeat.set(120, 120);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), new THREE.MeshLambertMaterial({ map: groundTex }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02;
    g.add(ground);
    // asfalto con línea central discontinua
    const roadTex = canvasTex(256, 256, (c, w, h) => {
      noise(c, w, h, d.road, 'rgba(255,255,255,0.05)', 1400, 3);
      c.fillStyle = 'rgba(255,255,255,0.85)'; c.fillRect(w / 2 - 5, 0, 10, h / 2);
      c.fillStyle = 'rgba(255,255,255,0.6)'; c.fillRect(6, 0, 6, h); c.fillRect(w - 12, 0, 6, h);
    });
    g.add(new THREE.Mesh(this.ribbon(hw, -hw, 0.01, 14), new THREE.MeshLambertMaterial({ map: roadTex, side: THREE.DoubleSide })));
    // pianos (bordillos)
    const curbTex = canvasTex(64, 64, (c, w, h) => { c.fillStyle = d.wall[1]; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; c.fillRect(0, 0, w, h / 2); });
    const curbMat = new THREE.MeshLambertMaterial({ map: curbTex, side: THREE.DoubleSide });
    g.add(new THREE.Mesh(this.ribbon(hw + 1.4, hw, 0.02, 3), curbMat));
    g.add(new THREE.Mesh(this.ribbon(-hw, -hw - 1.4, 0.02, 3), curbMat));
    // muros
    const wallTex = canvasTex(128, 32, (c, w, h) => { c.fillStyle = d.wall[0]; c.fillRect(0, 0, w, h); c.fillStyle = d.wall[1]; c.fillRect(0, 0, w / 2, h); c.fillStyle = 'rgba(0,0,0,0.15)'; c.fillRect(0, h - 5, w, 5); });
    const wallMat = new THREE.MeshLambertMaterial({ map: wallTex, side: THREE.DoubleSide });
    g.add(new THREE.Mesh(this.wall(hw + WALL_EXTRA, 1.3, 8), wallMat));
    g.add(new THREE.Mesh(this.wall(-hw - WALL_EXTRA, 1.3, 8), wallMat));
    // línea de meta a cuadros
    const checker = canvasTex(128, 32, (c, w, h) => { for (let x = 0; x < 8; x++) for (let y = 0; y < 2; y++) { c.fillStyle = (x + y) % 2 ? '#111' : '#fff'; c.fillRect(x * 16, y * 16, 16, 16); } }, false);
    const fin = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, 3), new THREE.MeshLambertMaterial({ map: checker }));
    fin.rotation.x = -Math.PI / 2; fin.rotation.z = this.heading(0);
    fin.position.set(this.px[0], 0.03, this.pz[0]);
    g.add(fin);
    // arco de salida
    const archMat = new THREE.MeshLambertMaterial({ color: 0x222831 });
    const bannerTex = canvasTex(512, 64, (c, w, h) => {
      c.fillStyle = '#ff3d71'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#fff'; c.font = 'bold 44px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('KARTS FIESTA', w / 2, h / 2 + 2);
    }, false);
    const arch = new THREE.Group();
    for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.8, 8, 0.8), archMat); p.position.set(s * (hw + 2.5), 4, 0); arch.add(p); }
    const banner = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 + 6, 2, 0.5), [archMat, archMat, archMat, archMat, new THREE.MeshLambertMaterial({ map: bannerTex }), new THREE.MeshLambertMaterial({ map: bannerTex })]);
    banner.position.y = 8; arch.add(banner);
    arch.position.set(this.px[0], 0, this.pz[0]); arch.rotation.y = this.heading(0);
    g.add(arch);
    // decoración
    g.add(this.buildDeco());
    return g;
  }

  buildDeco() {
    const d = this.def, r = mulberry(d.id.length * 999 + 3), g = new THREE.Group();
    const b = this.bounds, spots = [];
    const minDist = this.halfW + WALL_EXTRA + 4;
    let tries = 0;
    while (spots.length < 260 && tries < 6000) {
      tries++;
      const x = b.minx - 120 + r() * (b.maxx - b.minx + 240), z = b.minz - 120 + r() * (b.maxz - b.minz + 240);
      let ok = true;
      for (let i = 0; i < this.N; i += 3) { const dx = x - this.px[i], dz = z - this.pz[i]; if (dx * dx + dz * dz < minDist * minDist) { ok = false; break; } }
      if (ok) spots.push([x, z, 0.7 + r() * 0.9, r() * Math.PI * 2]);
    }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const place = (mesh, y, list) => {
      list.forEach(([x, z, sc, rot], i) => { q.setFromAxisAngle(up, rot); s.set(sc, sc, sc); p.set(x, y * sc, z); m.compose(p, q, s); mesh.setMatrixAt(i, m); });
      mesh.instanceMatrix.needsUpdate = true; g.add(mesh);
    };
    if (d.deco === 'trees') {
      place(new THREE.InstancedMesh(new THREE.CylinderGeometry(0.5, 0.7, 3, 6), new THREE.MeshLambertMaterial({ color: 0x8d5a2b }), spots.length), 1.5, spots);
      place(new THREE.InstancedMesh(new THREE.IcosahedronGeometry(3, 0), new THREE.MeshLambertMaterial({ color: 0x2e7d32, flatShading: true }), spots.length), 5, spots);
    } else if (d.deco === 'pines') {
      place(new THREE.InstancedMesh(new THREE.CylinderGeometry(0.4, 0.6, 2, 6), new THREE.MeshLambertMaterial({ color: 0x6d4c41 }), spots.length), 1, spots);
      place(new THREE.InstancedMesh(new THREE.ConeGeometry(2.6, 7, 7), new THREE.MeshLambertMaterial({ color: 0x1b5e3a, flatShading: true }), spots.length), 5.5, spots);
      place(new THREE.InstancedMesh(new THREE.ConeGeometry(1.4, 2.4, 7), new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), spots.length), 8.4, spots);
    } else {
      const cactus = spots.slice(0, 170), rocks = spots.slice(170);
      place(new THREE.InstancedMesh(new THREE.CylinderGeometry(0.8, 0.9, 6, 8), new THREE.MeshLambertMaterial({ color: 0x4f8a3c }), cactus.length), 3, cactus);
      const arms = cactus.map(([x, z, sc, rot]) => [x + Math.cos(rot) * 1.2 * sc, z + Math.sin(rot) * 1.2 * sc, sc * 0.6, rot]);
      place(new THREE.InstancedMesh(new THREE.CylinderGeometry(0.6, 0.6, 4, 8), new THREE.MeshLambertMaterial({ color: 0x5b9a46 }), arms.length), 5, arms);
      place(new THREE.InstancedMesh(new THREE.DodecahedronGeometry(2.5, 0), new THREE.MeshLambertMaterial({ color: 0xb5835a, flatShading: true }), rocks.length), 1, rocks);
    }
    return g;
  }
}

// ---------- modelos ----------
export function makeKartMesh(color) {
  const g = new THREE.Group();
  const col = new THREE.MeshLambertMaterial({ color });
  const dark = new THREE.MeshLambertMaterial({ color: 0x222222 });
  const white = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const body = new THREE.Group(); g.add(body);
  const add = (geo, mat, x, y, z, parent = body) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
  add(new THREE.BoxGeometry(2.2, 0.6, 3.2), col, 0, 0.65, 0);
  add(new THREE.BoxGeometry(1.7, 0.45, 1.1), col, 0, 0.55, 1.9);
  add(new THREE.BoxGeometry(2.4, 0.3, 0.5), dark, 0, 0.5, 2.5);
  add(new THREE.BoxGeometry(1.4, 0.9, 0.35), dark, 0, 1.25, -0.8);
  add(new THREE.BoxGeometry(2.6, 0.16, 0.6), col, 0, 1.55, -1.75);
  add(new THREE.BoxGeometry(0.15, 0.6, 0.15), dark, -0.8, 1.2, -1.7);
  add(new THREE.BoxGeometry(0.15, 0.6, 0.15), dark, 0.8, 1.2, -1.7);
  // piloto
  add(new THREE.CylinderGeometry(0.45, 0.55, 0.8, 8), col, 0, 1.3, -0.3);
  const helmet = add(new THREE.SphereGeometry(0.55, 14, 10), white, 0, 2.0, -0.25);
  add(new THREE.BoxGeometry(0.8, 0.3, 0.2), new THREE.MeshLambertMaterial({ color: 0x1a237e }), 0, 2.02, 0.22);
  add(new THREE.BoxGeometry(0.12, 0.12, 1.1), col, 0, 2.5, -0.25).scale.set(1, 1, 1);
  helmet.scale.set(1, 1, 1.05);
  // ruedas
  const wheels = [];
  const wg = new THREE.CylinderGeometry(0.55, 0.55, 0.55, 12); wg.rotateZ(Math.PI / 2);
  for (const [x, z] of [[-1.3, 1.2], [1.3, 1.2], [-1.3, -1.15], [1.3, -1.15]]) wheels.push(add(wg, dark, x, 0.55, z, g));
  // sombra
  const sh = new THREE.Mesh(new THREE.CircleGeometry(1.9, 16), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }));
  sh.rotation.x = -Math.PI / 2; sh.position.y = 0.04; sh.scale.set(0.8, 1.15, 1); g.add(sh);
  // llama de turbo
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.8, 8), new THREE.MeshBasicMaterial({ color: 0xff9800, transparent: true, opacity: 0.9 }));
  flame.rotation.x = -Math.PI / 2; flame.position.set(0, 0.7, -2.6); flame.visible = false; g.add(flame);
  // escudo
  const shield = new THREE.Mesh(new THREE.SphereGeometry(2.4, 16, 12), new THREE.MeshBasicMaterial({ color: 0x4dd0ff, transparent: true, opacity: 0.3, depthWrite: false }));
  shield.position.y = 1.1; shield.visible = false; g.add(shield);
  g.userData = { body, wheels, flame, shield };
  return g;
}

function itemBoxMesh() {
  const tex = canvasTex(128, 128, (c, w, h) => {
    const gr = c.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, '#ff5ec4'); gr.addColorStop(0.5, '#ffd84d'); gr.addColorStop(1, '#4de1ff');
    c.fillStyle = gr; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#fff'; c.lineWidth = 10; c.strokeRect(5, 5, w - 10, h - 10);
    c.fillStyle = '#fff'; c.font = 'bold 84px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('?', w / 2, h / 2 + 4);
  }, false);
  return new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.7, 1.7), new THREE.MeshLambertMaterial({ map: tex, transparent: true, opacity: 0.92 }));
}

// ---------- carrera ----------
export class Race {
  /**
   * entrants: [{ id, name, color, bot }]
   */
  constructor(scene, track, entrants, laps, onEvent) {
    this.scene = scene; this.track = track; this.laps = laps; this.onEvent = onEvent || (() => {});
    this.group = new THREE.Group(); scene.add(this.group);
    this.time = 0; this.phase = 'countdown'; this.countdown = 3.6; this.finishOrder = 0; this.endTimer = -1;
    const T = track, N = T.N;
    this.karts = entrants.map((e, i) => {
      const idx = (N - 8 - Math.floor(i / 2) * 7 + N) % N;
      const lat = (i % 2 ? -1 : 1) * 4;
      const mesh = makeKartMesh(e.color);
      this.group.add(mesh);
      const k = {
        id: e.id, name: e.name, color: e.color, bot: !!e.bot, mesh,
        x: T.px[idx] + T.nx[idx] * lat, z: T.pz[idx] + T.nz[idx] * lat, heading: T.heading(idx), speed: 0,
        idx, lap: 0, half: true, lat: 0, progress: 0, rank: i + 1,
        item: null, boost: 0, spin: 0, shield: 0, wallHit: 0, offroad: false,
        finished: false, finishTime: 0, place: 0,
        lane: (Math.random() * 2 - 1) * 4, laneT: 0, skill: 0.9 + Math.random() * 0.07, itemDelay: 0,
        steerVis: 0, wheelRot: 0, input: { s: 0, g: 0, b: 0 },
      };
      k.progress = k.lap * N + k.idx;
      return k;
    });
    // cajas de objetos
    this.boxes = [];
    for (const spot of T.itemSpots) {
      for (let j = -1.5; j <= 1.5; j++) {
        const m = itemBoxMesh();
        const x = T.px[spot] + T.nx[spot] * j * 3.6, z = T.pz[spot] + T.nz[spot] * j * 3.6;
        m.position.set(x, 1.4, z); this.group.add(m);
        this.boxes.push({ x, z, mesh: m, active: true, respawn: 0 });
      }
    }
    this.oils = []; this.rockets = [];
    this.tmp = { x: 0, z: 0, i: 0 };
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }

  kart(id) { return this.karts.find((k) => k.id === id); }

  useItem(id) {
    const k = this.kart(id);
    if (!k || !k.item || this.phase !== 'race' || k.spin > 0) return;
    const it = k.item; k.item = null;
    const fx = Math.sin(k.heading), fz = Math.cos(k.heading);
    if (it === 'turbo') { k.boost = 1.6; }
    else if (it === 'escudo') { k.shield = 8; }
    else if (it === 'aceite') {
      const m = new THREE.Mesh(new THREE.CircleGeometry(2.3, 18), new THREE.MeshLambertMaterial({ color: 0x1b1410, transparent: true, opacity: 0.92 }));
      m.rotation.x = -Math.PI / 2;
      const x = k.x - fx * 4, z = k.z - fz * 4;
      m.position.set(x, 0.05, z); this.group.add(m);
      const sheen = new THREE.Mesh(new THREE.CircleGeometry(0.9, 12), new THREE.MeshBasicMaterial({ color: 0x6a4bff, transparent: true, opacity: 0.5 }));
      sheen.position.set(0.5, 0.4, 0.01); m.add(sheen);
      this.oils.push({ x, z, mesh: m, life: 25 });
    } else if (it === 'cohete') {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 1.8, 10), new THREE.MeshLambertMaterial({ color: 0xe53935 }));
      body.rotation.x = Math.PI / 2; g.add(body);
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.7, 10), new THREE.MeshLambertMaterial({ color: 0xffffff }));
      nose.rotation.x = Math.PI / 2; nose.position.z = 1.2; g.add(nose);
      const fire = new THREE.Mesh(new THREE.ConeGeometry(0.3, 1.2, 8), new THREE.MeshBasicMaterial({ color: 0xffb300 }));
      fire.rotation.x = -Math.PI / 2; fire.position.z = -1.4; g.add(fire);
      this.group.add(g);
      // objetivo: el kart inmediatamente delante
      const target = this.karts.filter((o) => o !== k && !o.finished && o.progress > k.progress).sort((a, b) => a.progress - b.progress)[0] || null;
      const s = k.idx * this.track.spacing + 3;
      this.rockets.push({ owner: k, target, s, lat: k.lat, x: k.x + fx * 3, z: k.z + fz * 3, h: k.heading, mesh: g, life: 6, homing: false });
    }
    this.onEvent('use', k, it);
  }

  hit(k, by) {
    if (k.shield > 0) { k.shield = 0; this.onEvent('block', k); return; }
    k.spin = 1.4; k.speed *= 0.25; k.boost = 0;
    this.onEvent('hit', k, by);
  }

  pickItem(k) {
    const n = this.karts.length;
    const t = n > 1 ? (k.rank - 1) / (n - 1) : 0.5; // 0 = primero, 1 = último
    const w = { turbo: 1 + 3 * t, aceite: 4 - 3 * t, cohete: 0.5 + 3.5 * t, escudo: 3 - 2 * t };
    let sum = 0; for (const v of Object.values(w)) sum += v;
    let r = Math.random() * sum;
    for (const [key, v] of Object.entries(w)) { r -= v; if (r <= 0) return key; }
    return 'turbo';
  }

  autopilot(k, leaderProgress) {
    const T = this.track, N = T.N;
    k.laneT -= 1 / 60;
    if (k.laneT <= 0) { k.lane = (Math.random() * 2 - 1) * (T.halfW - 3); k.laneT = 2 + Math.random() * 3; }
    const ahead = (k.idx + 12) % N;
    const tx = T.px[ahead] + T.nx[ahead] * k.lane, tz = T.pz[ahead] + T.nz[ahead] * k.lane;
    const desired = Math.atan2(tx - k.x, tz - k.z);
    const diff = wrapAngle(desired - k.heading);
    const inp = { s: clamp(-diff * 2.4, -1, 1), g: 1, b: Math.abs(diff) > 0.9 && k.speed > 16 ? 1 : 0 };
    // ajuste de dificultad: los bots se adaptan al líder humano
    if (k.bot) {
      const gap = (leaderProgress - k.progress) / N;
      k.botMax = k.skill * (1 + clamp(gap * 0.5, -0.18, 0.12));
      if (k.item) {
        k.itemDelay -= 1 / 60;
        if (k.itemDelay <= 0) {
          const behind = this.karts.some((o) => o !== k && o.progress < k.progress && k.progress - o.progress < 25);
          const ahead2 = this.karts.some((o) => o !== k && o.progress > k.progress);
          if (k.item === 'aceite' && !behind) k.itemDelay = 1;
          else if (k.item === 'cohete' && !ahead2) k.itemDelay = 1;
          else this.useItem(k.id);
        }
      }
    }
    return inp;
  }

  step(dt) {
    const T = this.track, N = T.N;
    if (this.phase === 'countdown') {
      const before = Math.ceil(this.countdown);
      this.countdown -= dt;
      const after = Math.ceil(this.countdown);
      if (after !== before) this.onEvent('count', null, after);
      if (this.countdown <= 0) { this.phase = 'race'; this.onEvent('go'); }
      this.updateVisuals(dt);
      return;
    }
    this.time += dt;
    const humans = this.karts.filter((k) => !k.bot);
    const leaderProgress = humans.length ? Math.max(...humans.map((k) => k.progress)) : Math.max(...this.karts.map((k) => k.progress));

    for (const k of this.karts) {
      let inp = k.input;
      if (k.bot || k.finished || k.auto) inp = this.autopilot(k, leaderProgress);
      if (k.finished && !k.bot) inp.g = 0.6;
      const offroad = k.offroad;
      let maxSp = offroad ? OFFROAD_SPEED : MAX_SPEED;
      if (k.bot && !k.finished) maxSp *= (k.botMax || k.skill);
      if (k.boost > 0) { maxSp = BOOST_SPEED; k.boost -= dt; }
      if (k.shield > 0) k.shield -= dt;
      if (k.wallHit > 0) k.wallHit -= dt;
      if (k.spin > 0) {
        k.spin -= dt; k.heading += 11 * dt; k.speed *= Math.pow(0.2, dt);
      } else {
        const g = inp.g ? (inp.g === true ? 1 : inp.g) : 0;
        if (g > 0) {
          if (k.speed < maxSp) k.speed = Math.min(maxSp, k.speed + (k.boost > 0 ? 60 : 24) * g * dt);
          else k.speed = Math.max(maxSp, k.speed - 30 * dt);
        } else if (inp.b) {
          k.speed = Math.max(-10, k.speed - (k.speed > 0 ? 40 : 14) * dt);
        } else {
          k.speed -= Math.sign(k.speed) * Math.min(Math.abs(k.speed), 9 * dt);
        }
        if (k.speed > maxSp && g === 0) k.speed = Math.max(maxSp, k.speed - 30 * dt);
        const sp = Math.abs(k.speed);
        const turn = 2.3 * clamp(sp / 10, 0, 1) * (1 - 0.25 * clamp(sp / BOOST_SPEED, 0, 1));
        k.heading -= clamp(inp.s || 0, -1, 1) * turn * Math.sign(k.speed || 1) * dt;
      }
      k.x += Math.sin(k.heading) * k.speed * dt;
      k.z += Math.cos(k.heading) * k.speed * dt;

      // seguimiento sobre la pista
      const prev = k.idx;
      const idx = T.nearest(k.x, k.z, prev);
      k.idx = idx;
      if (prev > N * 0.75 && idx < N * 0.25) {
        if (k.half) {
          k.lap++; k.half = false;
          if (k.lap > this.laps && !k.finished) {
            k.finished = true; k.finishTime = this.time; k.place = ++this.finishOrder;
            this.onEvent('finish', k);
          } else if (k.lap > 1) this.onEvent('lap', k, k.lap);
        }
      } else if (prev < N * 0.25 && idx > N * 0.75) { k.lap--; k.half = true; }
      if (idx > N * 0.4 && idx < N * 0.6) k.half = true;
      k.progress = k.lap * N + idx;
      const dx = k.x - T.px[idx], dz = k.z - T.pz[idx];
      k.lat = dx * T.nx[idx] + dz * T.nz[idx];
      const alat = Math.abs(k.lat);
      k.offroad = alat > T.halfW + 1.2;
      const lim = T.halfW + WALL_EXTRA - KART_R;
      if (alat > lim) {
        const push = alat - lim, sgn = Math.sign(k.lat);
        k.x -= T.nx[idx] * push * sgn; k.z -= T.nz[idx] * push * sgn;
        k.lat = sgn * lim;
        // desvía el rumbo a lo largo del muro
        const along = Math.atan2(T.tx[idx], T.tz[idx]);
        const rel = wrapAngle(k.heading - along);
        if (Math.abs(rel) < Math.PI / 2) k.heading = along + rel * 0.5; else k.heading = along + Math.PI + wrapAngle(rel - Math.PI) * 0.5;
        if (k.wallHit <= 0) { k.speed *= 0.55; k.wallHit = 0.4; this.onEvent('wall', k); }
      }
    }

    // colisiones entre karts
    for (let i = 0; i < this.karts.length; i++) {
      for (let j = i + 1; j < this.karts.length; j++) {
        const a = this.karts[i], b = this.karts[j];
        const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
        if (d < KART_R * 2 && d > 0.001) {
          const o = (KART_R * 2 - d) / 2, ux = dx / d, uz = dz / d;
          a.x -= ux * o; a.z -= uz * o; b.x += ux * o; b.z += uz * o;
          const avg = (a.speed + b.speed) / 2; a.speed = a.speed * 0.8 + avg * 0.2; b.speed = b.speed * 0.8 + avg * 0.2;
          if (a.shield > 0 && b.shield <= 0) this.hit(b, a); else if (b.shield > 0 && a.shield <= 0) this.hit(a, b);
        }
      }
    }

    // cajas
    for (const bx of this.boxes) {
      if (!bx.active) { bx.respawn -= dt; if (bx.respawn <= 0) { bx.active = true; bx.mesh.visible = true; } continue; }
      for (const k of this.karts) {
        const dx = k.x - bx.x, dz = k.z - bx.z;
        if (dx * dx + dz * dz < 2.7 * 2.7) {
          bx.active = false; bx.respawn = 3; bx.mesh.visible = false;
          if (!k.item && !k.finished) { k.item = this.pickItem(k); k.itemDelay = 1 + Math.random() * 3; this.onEvent('item', k, k.item); }
          break;
        }
      }
    }
    // manchas de aceite
    for (const o of this.oils) {
      o.life -= dt;
      for (const k of this.karts) {
        if (o.life <= 0 || k.spin > 0) continue;
        const dx = k.x - o.x, dz = k.z - o.z;
        if (dx * dx + dz * dz < 2.6 * 2.6) { this.hit(k, null); o.life = 0; }
      }
      if (o.life <= 0) this.group.remove(o.mesh);
    }
    this.oils = this.oils.filter((o) => o.life > 0);
    // cohetes
    for (const r of this.rockets) {
      r.life -= dt;
      const tg = r.target;
      if (tg && !r.homing && Math.hypot(tg.x - r.x, tg.z - r.z) < 28) r.homing = true;
      if (r.homing && tg) {
        const des = Math.atan2(tg.x - r.x, tg.z - r.z);
        r.h += clamp(wrapAngle(des - r.h), -5 * dt, 5 * dt);
        r.x += Math.sin(r.h) * 68 * dt; r.z += Math.cos(r.h) * 68 * dt;
      } else {
        r.s += 68 * dt;
        if (tg) r.lat += clamp(tg.lat - r.lat, -10 * dt, 10 * dt);
        const p = T.pointAt(r.s, r.lat, this.tmp);
        r.h = Math.atan2(p.x - r.x, p.z - r.z);
        r.x = p.x; r.z = p.z;
      }
      for (const k of this.karts) {
        if (k === r.owner || r.life <= 0) continue;
        if (Math.hypot(k.x - r.x, k.z - r.z) < 2.6) { this.hit(k, r.owner); r.life = 0; this.onEvent('boom', k); }
      }
      if (r.life <= 0) this.group.remove(r.mesh);
    }
    this.rockets = this.rockets.filter((r) => r.life > 0);

    // posiciones
    const order = [...this.karts].sort((a, b) => {
      if (a.finished && b.finished) return a.place - b.place;
      if (a.finished) return -1; if (b.finished) return 1;
      return b.progress - a.progress;
    });
    order.forEach((k, i) => { k.rank = i + 1; });

    // fin de carrera: todos los humanos terminan, o 25 s después del primero
    if (this.phase === 'race') {
      const allHumansDone = humans.length > 0 && humans.every((k) => k.finished);
      if (this.finishOrder > 0 && this.endTimer < 0) this.endTimer = humans.length ? 25 : 3;
      if (this.endTimer >= 0) this.endTimer -= dt;
      if (allHumansDone || (this.endTimer >= 0 && this.endTimer <= 0) || (!humans.length && this.karts.every((k) => k.finished))) {
        this.phase = 'done';
        this.onEvent('done', null, this.results());
      }
    }
    this.updateVisuals(dt);
  }

  results() {
    return [...this.karts].sort((a, b) => a.rank - b.rank).map((k) => ({
      id: k.id, name: k.name, color: k.color, bot: k.bot, rank: k.rank, time: k.finished ? k.finishTime : null,
    }));
  }

  updateVisuals(dt) {
    const t = performance.now() / 1000;
    for (const k of this.karts) {
      const m = k.mesh, u = m.userData;
      m.position.set(k.x, 0, k.z);
      m.rotation.y = k.heading;
      const steer = k.spin > 0 ? 0 : clamp(k.input.s || 0, -1, 1);
      k.steerVis += (steer - k.steerVis) * Math.min(1, dt * 8);
      u.body.rotation.z = k.steerVis * 0.08 * clamp(k.speed / MAX_SPEED, 0, 1);
      u.body.position.y = k.offroad && Math.abs(k.speed) > 3 ? Math.sin(t * 40) * 0.06 : 0;
      k.wheelRot += k.speed * dt / 0.55;
      u.wheels.forEach((w, i) => { w.rotation.x = k.wheelRot; if (i < 2) w.rotation.y = -k.steerVis * 0.35; });
      u.flame.visible = k.boost > 0;
      if (u.flame.visible) u.flame.scale.set(1, 0.8 + Math.random() * 0.6, 1);
      u.shield.visible = k.shield > 0;
    }
    for (const b of this.boxes) { b.mesh.rotation.y = t * 1.5; b.mesh.rotation.x = t * 0.7; b.mesh.position.y = 1.5 + Math.sin(t * 2 + b.x) * 0.25; }
    for (const r of this.rockets) { r.mesh.position.set(r.x, 1, r.z); r.mesh.rotation.y = r.h; }
  }
}

// ---------- cámaras ----------
export class ChaseCam {
  constructor() {
    this.cam = new THREE.PerspectiveCamera(70, 1, 0.3, 1500);
    this.init = false;
  }
  update(k, dt) {
    const h = k.spin > 0 ? (this.lastH ?? k.heading) : k.heading;
    this.lastH = this.lastH === undefined ? h : this.lastH + wrapAngle(h - this.lastH) * Math.min(1, dt * 6);
    const fx = Math.sin(this.lastH), fz = Math.cos(this.lastH);
    const tx = k.x - fx * 8.5, tz = k.z - fz * 8.5, ty = 4.4;
    if (!this.init) { this.cam.position.set(tx, ty, tz); this.init = true; }
    const a = Math.min(1, dt * 10);
    this.cam.position.x += (tx - this.cam.position.x) * a;
    this.cam.position.z += (tz - this.cam.position.z) * a;
    this.cam.position.y += (ty - this.cam.position.y) * a;
    this.cam.lookAt(k.x + fx * 6, 1.4, k.z + fz * 6);
    const fov = k.boost > 0 ? 82 : 70;
    if (Math.abs(this.cam.fov - fov) > 0.1) { this.cam.fov += (fov - this.cam.fov) * Math.min(1, dt * 5); this.cam.updateProjectionMatrix(); }
  }
}
