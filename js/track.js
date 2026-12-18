// Track: GLB world + runtime-baked heightmap + route + banners + gantry + gates.
// The heightmap (top-3 surfaces per cell) and the racing route are derived from
// racetrack.glb at load time — no precomputed blobs needed.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SPONSORS } from './config.js';
import { ROUTE_WAYPOINTS, PANELS, BAKE_CFG } from './trackdata.js';

export class Track {
  constructor() {
    this.td = { path: [], vHint: [], startIdx: 0, loopLen: 1, roadHalfWidth: BAKE_CFG.roadHalfWidth };
    this.group = new THREE.Group();
    this.path = [];        // dense [{x,z,y,tan:[dx,dz],v}]
    this.loopLen = 1;
    this.startIdx = 0;
    this.halfW = BAKE_CFG.roadHalfWidth;
    this.panels = PANELS;
    // heightmap storage
    this.hw = 0; this.hh = 0;
    this.hLayers = null;   // Float32Array hw*hh*layers, sentinel -1e9
    this.L = BAKE_CFG.layers;
  }

  loadModel(onProgress) {
    // Retry up to 3 times — slow/lost connections must never hang the loading
    // screen forever (CrazyGames: the game must always reach gameplay).
    const tryOnce = (attempt) => new Promise((res, rej) => {
      new GLTFLoader().load(
        'racetrack.glb' + (attempt > 0 ? `?r=${Date.now()}` : ''),
        (gltf) => {
          const obj = gltf.scene;
          obj.traverse(o => {
            if (o.isMesh) {
              o.castShadow = false;
              o.receiveShadow = false;
              o.matrixAutoUpdate = false;
              o.updateMatrix();
              o.frustumCulled = true;
            }
          });
          this.group.add(obj);
          res(obj);
        },
        (ev) => { if (ev.total) onProgress(ev.loaded / ev.total); },
        rej
      );
    });
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const run = async () => {
      let lastErr = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          if (attempt > 0) { await wait(900); onProgress(0); }
          return await tryOnce(attempt);
        } catch (e) { lastErr = e; }
      }
      throw lastErr || new Error('track load failed');
    };
    return run();
  }

  // ---------- runtime heightmap bake from GLB triangles ----------
  bakeHeightmap(obj) {
    const cfg = BAKE_CFG;
    const W = Math.round((cfg.x1 - cfg.x0) / cfg.spacing) + 1;
    const H = Math.round((cfg.z1 - cfg.z0) / cfg.spacing) + 1;
    this.hw = W; this.hh = H;
    const L = this.L;
    const cells = new Array(W * H);
    const SP = cfg.spacing;
    const meshInfos = [];

    // pass 1: classify meshes (skip backdrop, underworld, trees/poles, panels)
    obj.updateMatrixWorld(true);
    obj.traverse(o => {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
      const g = o.geometry;
      g.computeBoundingBox();
      const bb = g.boundingBox.clone().applyMatrix4(o.matrixWorld);
      const dx = bb.max.x - bb.min.x, dy = bb.max.y - bb.min.y, dz = bb.max.z - bb.min.z;
      if (dx > cfg.maxFootprint || dz > cfg.maxFootprint) return;   // backdrop planes
      if (bb.max.y < cfg.minAbsY) return;                            // underworld
      if (bb.min.x < cfg.x0 - 40 || bb.max.x > cfg.x1 + 40 || bb.min.z < cfg.z0 - 40 || bb.max.z > cfg.z1 + 40) return;
      const footprint = dx * dz;
      const drive = !(dy > 4.0 && footprint < 400);                  // skip trees/poles/lamps
      meshInfos.push({ mesh: o, drive });
    });

    // pass 2: rasterize horizontal triangles of drivable meshes
    for (const info of meshInfos) {
      if (!info.drive) continue;
      const g = info.mesh.geometry;
      const pos = g.attributes.position;
      const idx = g.index;
      const mw = info.mesh.matrixWorld;
      const nVerts = pos.count;
      const wx = new Float32Array(nVerts), wy = new Float32Array(nVerts), wz = new Float32Array(nVerts);
      const v = new THREE.Vector3();
      for (let i = 0; i < nVerts; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mw);
        wx[i] = v.x; wy[i] = v.y; wz[i] = v.z;
      }
      const triCount = idx ? idx.count / 3 : nVerts / 3;
      for (let t = 0; t < triCount; t++) {
        let a, b, c;
        if (idx) { a = idx.getX(t * 3); b = idx.getX(t * 3 + 1); c = idx.getX(t * 3 + 2); }
        else { a = t * 3; b = t * 3 + 1; c = t * 3 + 2; }
        const x1 = wx[a], y1 = wy[a], z1 = wz[a];
        const x2 = wx[b], y2 = wy[b], z2 = wz[b];
        const x3 = wx[c], y3 = wy[c], z3 = wz[c];
        const e1x = x2 - x1, e1y = y2 - y1, e1z = z2 - z1;
        const e2x = x3 - x1, e2y = y3 - y1, e2z = z3 - z1;
        const nx = e1y * e2z - e1z * e2y;
        const ny = e1z * e2x - e1x * e2z;
        const nz = e1x * e2y - e1y * e2x;
        const nl = Math.hypot(nx, ny, nz);
        if (nl < 1e-9) continue;
        if (Math.abs(ny / nl) < 0.55) continue;           // only horizontal-ish surfaces
        const minX = Math.min(x1, x2, x3), maxX = Math.max(x1, x2, x3);
        const minZ = Math.min(z1, z2, z3), maxZ = Math.max(z1, z2, z3);
        let c0 = Math.floor((minX - cfg.x0) / SP), c1 = Math.floor((maxX - cfg.x0) / SP);
        let r0 = Math.floor((minZ - cfg.z0) / SP), r1 = Math.floor((maxZ - cfg.z0) / SP);
        if (c1 < 0 || r1 < 0 || c0 >= W || r0 >= H) continue;
        if (c0 < 0) c0 = 0; if (r0 < 0) r0 = 0;
        if (c1 > W - 1) c1 = W - 1; if (r1 > H - 1) r1 = H - 1;
        if (c1 - c0 > 250 || r1 - r0 > 250) continue;
        const den = (z2 - z3) * (x1 - x3) + (x3 - x2) * (z1 - z3);
        if (Math.abs(den) < 1e-9) continue;
        for (let r = r0; r <= r1; r++) {
          const gz = (r + 0.5) * SP + cfg.z0;
          for (let cc = c0; cc <= c1; cc++) {
            const gx = (cc + 0.5) * SP + cfg.x0;
            const aB = ((z2 - z3) * (gx - x3) + (x3 - x2) * (gz - z3)) / den;
            const bB = ((z3 - z1) * (gx - x3) + (x1 - x3) * (gz - z3)) / den;
            const cB = 1 - aB - bB;
            if (aB < -0.05 || bB < -0.05 || cB < -0.05) continue;
            const h = aB * y1 + bB * y2 + cB * y3;
            const ci = r * W + cc;
            let arr = cells[ci];
            if (!arr) { arr = []; cells[ci] = arr; }
            arr.push(h);
          }
        }
      }
    }

    // pass 3: cluster into top-N layers per cell
    const flat = new Float32Array(W * H * L).fill(-1e9);
    for (let ci = 0; ci < W * H; ci++) {
      const arr = cells[ci];
      if (!arr || !arr.length) continue;
      arr.sort((p, q) => q - p); // descending
      const layers = [];
      let cur = arr[0], cnt = 1;
      for (let k = 1; k < arr.length; k++) {
        if (Math.abs(arr[k] - cur) <= cfg.mergeTol) { cur = (cur * cnt + arr[k]) / (cnt + 1); cnt++; }
        else { layers.push(cur); cur = arr[k]; cnt = 1; }
      }
      layers.push(cur);
      for (let l = 0; l < Math.min(L, layers.length); l++) flat[ci * L + l] = layers[l];
    }
    this.hLayers = flat;
  }

  // ---------- height sampling (multi-layer, nearest to current Y) ----------
  layersAt(x, z) {
    const cfg = BAKE_CFG;
    const c = Math.floor((x - cfg.x0) / cfg.spacing), r = Math.floor((z - cfg.z0) / cfg.spacing);
    if (c < 0 || r < 0 || c >= this.hw || r >= this.hh) return [];
    const out = [];
    const base = (r * this.hw + c) * this.L;
    for (let l = 0; l < this.L; l++) {
      const v = this.hLayers[base + l];
      if (v > -1e8) out.push(v);
    }
    return out;
  }
  // pick layer nearest to refY within tolerance; fallback topmost below ref, else topmost
  heightAt(x, z, refY) {
    const ls = this.layersAt(x, z);
    if (!ls.length) return null;
    if (refY === undefined || refY === null) return Math.max(...ls);
    let best = null, bestD = 1e9;
    for (const h of ls) {
      const d = Math.abs(h - refY);
      if (d < bestD) { bestD = d; best = h; }
    }
    if (bestD <= 3.5) return best;
    // prefer highest layer below refY (stay on bridge/road, not water)
    const below = ls.filter(h => h <= refY + 1.2);
    return below.length ? Math.max(...below) : Math.max(...ls);
  }

  // ---------- route: waypoints -> dense racing line ----------
  buildRoute() {
    const W = ROUTE_WAYPOINTS;
    const P = W.length;
    const N = BAKE_CFG.routePoints;
    // closed Catmull-Rom sampling
    const raw = [];
    const cr = (p0, p1, p2, p3, t) => {
      const t2 = t * t, t3 = t2 * t;
      return [
        0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ];
    };
    for (let i = 0; i < P; i++) {
      const p0 = W[(i - 1 + P) % P], p1 = W[i], p2 = W[(i + 1) % P], p3 = W[(i + 2) % P];
      for (let s = 0; s < 24; s++) raw.push(cr(p0, p1, p2, p3, s / 24));
    }
    // smoothing (moving average, wrap-around)
    let pts = raw;
    for (let pass = 0; pass < 4; pass++) {
      const n = pts.length;
      const out = new Array(n);
      for (let i = 0; i < n; i++) {
        let sx = 0, sz = 0;
        for (let k = -6; k <= 6; k++) {
          const q = pts[(i + k + n * 4) % n];
          sx += q[0]; sz += q[1];
        }
        out[i] = [sx / 13, sz / 13];
      }
      pts = out;
    }
    // arc-length resample to N points
    const M = pts.length;
    const segLen = new Float64Array(M);
    let total = 0;
    for (let i = 0; i < M; i++) {
      const q = pts[(i + 1) % M];
      const d = Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]);
      segLen[i] = d; total += d;
    }
    const xi = new Float64Array(N), zi = new Float64Array(N);
    let seg = 0, acc = 0;
    for (let i = 0; i < N; i++) {
      const target = total * i / N;
      while (acc + segLen[seg] < target && seg < M - 1) { acc += segLen[seg]; seg++; }
      const f = segLen[seg] > 0 ? (target - acc) / segLen[seg] : 0;
      const q = pts[(seg + 1) % M];
      xi[i] = pts[seg][0] + (q[0] - pts[seg][0]) * f;
      zi[i] = pts[seg][1] + (q[1] - pts[seg][1]) * f;
    }
    // heights along route (layer continuity, glitch repair)
    const hgt = new Float64Array(N);
    let prev = null;
    for (let i = 0; i < N; i++) {
      const ls = this.layersAt(xi[i], zi[i]);
      let h;
      if (!ls.length) h = prev !== null ? prev : 0;
      else if (prev === null) h = Math.max(...ls);
      else {
        h = ls[0];
        let bd = Math.abs(h - prev);
        for (const l of ls) { const d = Math.abs(l - prev); if (d < bd) { bd = d; h = l; } }
        if (Math.abs(h - prev) > 8) h = prev;   // cliff glitch: hold previous
      }
      hgt[i] = h; prev = h;
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < N; i++) {
        const a = hgt[(i - 1 + N) % N], b = hgt[i], c = hgt[(i + 1) % N];
        if (Math.abs(b - a) > 6 && Math.abs(b - c) > 6) hgt[i] = (a + c) / 2;
      }
    }
    // tangents + curvature + AI speed hints
    const tan = [];
    for (let i = 0; i < N; i++) {
      const dx = xi[(i + 1) % N] - xi[(i - 1 + N) % N];
      const dz = zi[(i + 1) % N] - zi[(i - 1 + N) % N];
      const l = Math.hypot(dx, dz) || 1;
      tan.push([dx / l, dz / l]);
    }
    const step = 2;
    const vHint = new Array(N);
    for (let i = 0; i < N; i++) {
      const t0 = tan[(i - step + N) % N], t1 = tan[(i + step) % N];
      const dot = Math.max(-1, Math.min(1, t0[0] * t1[0] + t0[1] * t1[1]));
      const ang = Math.acos(dot);
      const ds = Math.max(step * (total / N) * 2, 1.0);
      const curv = ang / ds;
      vHint[i] = Math.min(56, Math.max(13, Math.sqrt(30 / Math.max(curv, 1e-4))));
    }
    // braking anticipation (smooth backwards)
    const dsStep = (total / N);
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < N; i++) {
        const j = (i - 1 + N) % N;
        vHint[j] = Math.min(vHint[j], Math.sqrt(vHint[i] * vHint[i] + 2 * 8 * dsStep));
      }
    }
    // start index: nearest to (-40, 412) on the main straight
    let startIdx = 0, bestD = 1e9;
    for (let i = 0; i < N; i++) {
      const d = (xi[i] + 40) ** 2 + (zi[i] - 412) ** 2;
      if (d < bestD) { bestD = d; startIdx = i; }
    }
    this.td = { path: [], vHint, startIdx, loopLen: total, roadHalfWidth: BAKE_CFG.roadHalfWidth };
    for (let i = 0; i < N; i++) this.td.path.push([xi[i], zi[i], hgt[i]]);
    this.buildPath();
    return this.td;
  }

  buildPath() {
    const td = this.td;
    this.path = td.path.map(([x, z, y], i) => {
      const nx = td.path[(i + 1) % td.path.length][0];
      const nz = td.path[(i + 1) % td.path.length][1];
      const px = td.path[(i - 1 + td.path.length) % td.path.length][0];
      const pz = td.path[(i - 1 + td.path.length) % td.path.length][1];
      let dx = nx - px, dz = nz - pz;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      return { x, z, y, tan: [dx, dz], v: td.vHint[i] };
    });
    this.loopLen = td.loopLen;
    this.startIdx = td.startIdx;
    this.halfW = td.roadHalfWidth;
    this.N = this.path.length;
  }

  idxDist(i, j) { // forward distance from i to j in points
    const N = this.N;
    let d = (j - i) % N;
    if (d < 0) d += N;
    return d;
  }
  // nearest path index to a position, search window around hint
  nearestIdx(x, z, hint) {
    const N = this.N;
    let best = hint, bestD = 1e9;
    const win = 60;
    for (let k = -win; k <= win; k++) {
      const i = ((hint + k) % N + N) % N;
      const p = this.path[i];
      const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }
  // signed lateral offset from route (+ = right of direction)
  lateralOffset(x, z, idx) {
    const p = this.path[idx];
    const dx = x - p.x, dz = z - p.z;
    const rx = p.tan[1], rz = -p.tan[0];
    return dx * rx + dz * rz;
  }

  // ---------- visuals ----------
  makeTextTexture(text, opts = {}) {
    const w = opts.w || 512, h = opts.h || 128;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, opts.bg1 || '#182234');
    grad.addColorStop(1, opts.bg2 || '#0c1220');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = opts.border || '#ffb300';
    g.lineWidth = 6;
    g.strokeRect(4, 4, w - 8, h - 8);
    g.fillStyle = opts.fg || '#ffffff';
    g.font = `900 italic ${opts.size || 64}px Arial, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,0,0,.6)';
    g.shadowBlur = 6;
    g.fillText(text, w / 2, h / 2 + 2);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // text plane attached to existing model panels (face the road)
  applyPanelTexts() {
    const panels = this.panels || [];
    let count = 0;
    for (const p of panels) {
      let best = 1e9, bi = 0;
      for (let i = 0; i < this.N; i += 2) {
        const q = this.path[i];
        const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
        if (d < best) { best = d; bi = i; }
      }
      const dist = Math.sqrt(best);
      if (dist > 60) continue;              // panels near the route
      if (p.h < 0.4) continue;               // degenerate ground slabs
      const alongX = p.longAxis === 'x';
      const wLen = Math.min(p.w, 60) * 0.94;
      const hgt = Math.max(Math.min(p.h, 8), 1.1) * 0.86;
      const text = SPONSORS[(bi + count * 3) % SPONSORS.length];
      const isGantry = p.y > 12;
      const tex = this.makeTextTexture(isGantry ? (count % 2 ? 'CARGME GRAND PRIX' : 'START · FINISH') : text, {
        w: 1024, h: 256, size: 110,
        bg1: isGantry ? '#c62828' : '#182234',
        bg2: isGantry ? '#7f1616' : '#0c1220',
      });
      const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false });
      const geo = new THREE.PlaneGeometry(wLen, hgt);
      const mesh = new THREE.Mesh(geo, mat);
      const toward = new THREE.Vector3(this.path[bi].x - p.x, 0, this.path[bi].z - p.z).normalize();
      if (alongX) {
        mesh.rotation.y = toward.z >= 0 ? 0 : Math.PI;   // face +z or -z
      } else {
        mesh.rotation.y = toward.x >= 0 ? Math.PI / 2 : -Math.PI / 2; // face ±x
      }
      mesh.position.set(p.x, p.y + hgt * 0.12, p.z);
      const facing = new THREE.Vector3(0, 0, 1).applyEuler(mesh.rotation);
      mesh.position.addScaledVector(facing, 0.25);
      this.group.add(mesh);
      count++;
    }
    console.log('texted panels:', count);
  }

  // generated banner boards lining the whole circuit (alternating sides)
  buildBoards() {
    const step = 30; // points between boards (720 pts ≈ 6 units each → every ~180u)
    let s = 0;
    for (let i = 0; i < this.N; i += step) {
      const p = this.path[i];
      const side = (s++ % 2 === 0) ? 1 : -1;
      const off = this.halfW + 5.5;
      const rx = p.tan[1], rz = -p.tan[0];
      const x = p.x + rx * off * side;
      const z = p.z + rz * off * side;
      const gy = this.heightAt(x, z, p.y);
      if (gy === null) continue;
      const text = SPONSORS[(i / step + s) % SPONSORS.length];
      const tex = this.makeTextTexture(text, {
        w: 512, h: 128, size: 62,
        bg1: side > 0 ? '#182234' : '#231a30',
        bg2: side > 0 ? '#0c1220' : '#140c20',
        border: s % 2 ? '#ffb300' : '#3fa9f5',
      });
      const g = new THREE.Group();
      const boardW = 13, boardH = 3.2;
      const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false });
      const board = new THREE.Mesh(new THREE.PlaneGeometry(boardW, boardH), mat);
      board.position.y = 3.4;
      g.add(board);
      const back = new THREE.Mesh(
        new THREE.PlaneGeometry(boardW, boardH),
        new THREE.MeshLambertMaterial({ color: 0x10161f, side: THREE.DoubleSide })
      );
      back.position.y = 3.4; back.position.z = -0.12;
      g.add(back);
      const postMat = new THREE.MeshLambertMaterial({ color: 0x5a6472 });
      const pl = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 3.6, 8), postMat);
      pl.position.set(-boardW / 2 + 0.8, 1.6, -0.1);
      const pr = pl.clone(); pr.position.x = boardW / 2 - 0.8;
      g.add(pl, pr);
      const ang = Math.atan2(p.tan[0], p.tan[1]);
      g.rotation.y = ang + (side > 0 ? Math.PI / 2 : -Math.PI / 2);
      g.position.set(x, gy, z);
      this.group.add(g);
    }
    this.buildStraightBanners();
  }

  buildStraightBanners() {
    let i0 = 0;
    let best = 1e9;
    for (let i = 0; i < this.N; i++) {
      const p = this.path[i];
      const d = Math.abs(p.z - 412) + Math.abs(p.x + 200) * 0.2;
      if (p.x < -250 && d < best) { best = d; i0 = i; }
    }
    const texts = ['WELCOME TO CARGME GP', 'MOUNTAIN CIRCUIT', 'GRAB THE APEX!'];
    for (let k = 0; k < 3; k++) {
      const idx = (i0 + k * 14) % this.N;
      const p = this.path[idx];
      const off = this.halfW + 7;
      const rx = p.tan[1], rz = -p.tan[0];
      const x = p.x + rx * off, z = p.z + rz * off;
      const gy = this.heightAt(x, z, p.y);
      if (gy === null) continue;
      const tex = this.makeTextTexture(texts[k], { w: 1024, h: 192, size: 88, bg1: '#0f2a44', bg2: '#081420', border: '#3fa9f5', fg: '#eaf6ff' });
      const g = new THREE.Group();
      const board = new THREE.Mesh(
        new THREE.PlaneGeometry(20, 3.8),
        new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false })
      );
      board.position.y = 4.6;
      const back = new THREE.Mesh(new THREE.PlaneGeometry(20, 3.8), new THREE.MeshLambertMaterial({ color: 0x0d141d, side: THREE.DoubleSide }));
      back.position.y = 4.6; back.position.z = -0.12;
      const postMat = new THREE.MeshLambertMaterial({ color: 0x5a6472 });
      const pl = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 4.8, 8), postMat);
      pl.position.set(-9, 2.2, -0.1);
      const pr = pl.clone(); pr.position.x = 9;
      g.add(board, back, pl, pr);
      const ang = Math.atan2(p.tan[0], p.tan[1]);
      g.rotation.y = ang - Math.PI / 2;
      g.position.set(x, gy, z);
      this.group.add(g);
    }
  }

  buildStartGantry() {
    const i = this.startIdx;
    const p = this.path[i];
    const g = new THREE.Group();
    const postMat = new THREE.MeshLambertMaterial({ color: 0x333b46 });
    const H = 9;
    const postOff = 24;
    const pl = new THREE.Mesh(new THREE.BoxGeometry(1.1, H, 1.1), postMat);
    pl.position.set(-postOff, H / 2, 0);
    const pr = new THREE.Mesh(new THREE.BoxGeometry(1.1, H, 1.1), postMat);
    pr.position.set(postOff, H / 2, 0);
    const beamW = postOff * 2 + 3;
    const tex = this.makeTextTexture('CARGME GRAND PRIX · START / FINISH', {
      w: 2048, h: 256, size: 120, bg1: '#11151c', bg2: '#05070a', fg: '#ffffff', border: '#ffffff',
    });
    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(beamW, 3.6),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.FrontSide, toneMapped: false })
    );
    banner.position.y = H - 1.6;
    const bannerBack = new THREE.Mesh(
      new THREE.PlaneGeometry(beamW, 3.6),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.FrontSide, toneMapped: false })
    );
    bannerBack.position.y = H - 1.6;
    bannerBack.rotation.y = Math.PI;
    const cc = document.createElement('canvas');
    cc.width = 256; cc.height = 64;
    const cg = cc.getContext('2d');
    for (let r = 0; r < 4; r++)
      for (let c = 0; c < 16; c++) {
        cg.fillStyle = (r + c) % 2 ? '#111' : '#eee';
        cg.fillRect(c * 16, r * 16, 16, 16);
      }
    const ctex = new THREE.CanvasTexture(cc);
    ctex.colorSpace = THREE.SRGBColorSpace;
    const line = new THREE.Mesh(
      new THREE.PlaneGeometry(postOff * 2, 3.4),
      new THREE.MeshBasicMaterial({ map: ctex, transparent: false, opacity: 0.92 })
    );
    line.rotation.x = -Math.PI / 2;
    line.position.y = 0.06;
    g.add(pl, pr, banner, bannerBack, line);
    const ang = Math.atan2(p.tan[0], p.tan[1]);
    g.rotation.y = ang;
    g.position.set(p.x, p.y, p.z);
    this.group.add(g);
  }

  buildGates() {
    this.gates = [];
    const matPost = new THREE.MeshLambertMaterial({ color: 0x9aa4b2 });
    const NG = 10;
    for (let g = 0; g < NG; g++) {
      const i = (this.startIdx + Math.round(this.N * g / NG)) % this.N;
      const p = this.path[i];
      const grp = new THREE.Group();
      const glow = new THREE.MeshBasicMaterial({ color: 0x38e0ff, transparent: true, opacity: 0.9, toneMapped: false });
      const dim = new THREE.MeshBasicMaterial({ color: 0x3a4452, transparent: true, opacity: 0.6, toneMapped: false });
      const go = this.halfW + 4;
      const pl = new THREE.Mesh(new THREE.BoxGeometry(0.5, 5.5, 0.5), matPost);
      pl.position.set(-go, 2.75, 0);
      const pr = new THREE.Mesh(new THREE.BoxGeometry(0.5, 5.5, 0.5), matPost);
      pr.position.set(go, 2.75, 0);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(go * 2, 0.6, 0.36), glow);
      bar.position.y = 5.4;
      grp.add(pl, pr, bar);
      const ang = Math.atan2(p.tan[0], p.tan[1]);
      grp.rotation.y = ang;
      grp.position.set(p.x, p.y, p.z);
      this.group.add(grp);
      this.gates.push({ idx: i, group: grp, bar, mats: [glow, dim], passed: false });
    }
  }

  setGateActive(gi) {
    this.gates.forEach((gt, i) => {
      const m = i === gi ? gt.mats[0] : gt.mats[1];
      gt.bar.material = m;
    });
  }

  mapPath() {
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (const p of this.path) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    return { minX, maxX, minZ, maxZ };
  }
}
