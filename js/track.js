// Track: GLB world + baked heightmap/route + banners + gantry + gates.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SPONSORS } from './config.js';

export class Track {
  constructor() {
    this.td = null;        // baked data
    this.group = new THREE.Group();
    this.path = [];        // dense [{x,z,y,tan:[dx,dz],v,curv}]
    this.loopLen = 1;
    this.startIdx = 0;
    this.halfW = 12;
    this.panels = [];
  }

  loadData() {
    return fetch('js/trackdata.json').then(r => r.json()).then(td => {
      // decode base64 int16 LE heights
      const bin = atob(td.heightsB64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      td.heights = new Int16Array(bytes.buffer);
      this.td = td;
      return td;
    });
  }

  loadModel(onProgress) {
    return new Promise((res, rej) => {
      new GLTFLoader().load(
        'racetrack.glb',
        (gltf) => {
          const obj = gltf.scene;
          obj.traverse(o => {
            if (o.isMesh) {
              o.castShadow = false;
              o.receiveShadow = false;
              o.matrixAutoUpdate = false;
              o.updateMatrix();
            }
          });
          this.group.add(obj);
          res(obj);
        },
        (ev) => { if (ev.total) onProgress(ev.loaded / ev.total); },
        rej
      );
    });
  }

  // ---------- height sampling (multi-layer, nearest to current Y) ----------
  layersAt(x, z) {
    const td = this.td;
    const c = Math.floor((x - td.x0) / td.spacing), r = Math.floor((z - td.z0) / td.spacing);
    if (c < 0 || r < 0 || c >= td.w || r >= td.h) return [];
    const out = [];
    const base = (r * td.w + c) * td.layers;
    for (let l = 0; l < td.layers; l++) {
      const v = td.heights[base + l];
      if (v !== -32768) out.push(td.hMin + v * td.hScale);
    }
    return out;
  }
  // pick layer nearest to refY within tolerance; fallback topmost below ref, else topmost
  heightAt(x, z, refY) {
    const ls = this.layersAt(x, z);
    if (!ls.length) return null;
    if (refY === undefined) return Math.max(...ls);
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

  // ---------- route ----------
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
    // right vector = (tan.z, -tan.x) rotated: right of direction (dx,dz) in xz-plane = (dz, -dx)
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
    const panels = this.td.panels || [];
    let count = 0;
    for (const p of panels) {
      // distance to route
      let best = 1e9, bi = 0;
      for (let i = 0; i < this.N; i += 2) {
        const q = this.path[i];
        const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
        if (d < best) { best = d; bi = i; }
      }
      const dist = Math.sqrt(best);
      if (dist > 34) continue;              // only panels near the road
      if (p.h < 0.6) continue;               // degenerate thin slabs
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
      // orientation: panel long axis along x -> plane rotated so its width aligns x (default), face ±z
      // pick the face direction pointing toward the route point
      const toward = new THREE.Vector3(this.path[bi].x - p.x, 0, this.path[bi].z - p.z).normalize();
      if (alongX) {
        mesh.rotation.y = toward.z >= 0 ? 0 : Math.PI;   // face +z or -z
      } else {
        mesh.rotation.y = toward.x >= 0 ? Math.PI / 2 : -Math.PI / 2; // face ±x
      }
      mesh.position.set(p.x, p.y + hgt * 0.12, p.z);
      // offset slightly toward the facing side to avoid z-fight
      const facing = new THREE.Vector3(0, 0, 1).applyEuler(mesh.rotation);
      mesh.position.addScaledVector(facing, 0.25);
      this.group.add(mesh);
      count++;
    }
    console.log('texted panels:', count);
  }

  // generated banner boards all around the route
  buildBoards() {
    const step = 42; // points between boards (720 pts ≈ 6 units each → every ~250u)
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
      // board
      const boardW = 13, boardH = 3.2;
      const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false });
      const board = new THREE.Mesh(new THREE.PlaneGeometry(boardW, boardH), mat);
      board.position.y = 3.4;
      g.add(board);
      // back panel (dark)
      const back = new THREE.Mesh(
        new THREE.PlaneGeometry(boardW, boardH),
        new THREE.MeshLambertMaterial({ color: 0x10161f, side: THREE.DoubleSide })
      );
      back.position.y = 3.4; back.position.z = -0.12;
      g.add(back);
      // posts
      const postMat = new THREE.MeshLambertMaterial({ color: 0x5a6472 });
      const pl = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 3.6, 8), postMat);
      pl.position.set(-boardW / 2 + 0.8, 1.6, -0.1);
      const pr = pl.clone(); pr.position.x = boardW / 2 - 0.8;
      g.add(pl, pr);
      // face the road (perpendicular to tangent)
      const ang = Math.atan2(p.tan[0], p.tan[1]); // yaw of tangent
      g.rotation.y = ang + (side > 0 ? Math.PI / 2 : -Math.PI / 2);
      g.position.set(x, gy, z);
      this.group.add(g);
    }
    // a few big boards on the main straight
    this.buildStraightBanners();
  }

  buildStraightBanners() {
    // find straight segment indices near z≈412 heading east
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
      g.rotation.y = ang - Math.PI / 2; // left side of travel
      g.position.set(x, gy, z);
      this.group.add(g);
    }
  }

  buildStartGantry() {
    const i = this.startIdx;
    const p = this.path[i];
    const rx = p.tan[1], rz = -p.tan[0];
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
    // second face so text reads correctly from the approach side too
    const bannerBack = new THREE.Mesh(
      new THREE.PlaneGeometry(beamW, 3.6),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.FrontSide, toneMapped: false })
    );
    bannerBack.position.y = H - 1.6;
    bannerBack.rotation.y = Math.PI;
    // checkered start line on the road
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
      const rx = p.tan[1], rz = -p.tan[0];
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

  // minimap path (2D points normalized)
  mapPath() {
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (const p of this.path) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    return { minX, maxX, minZ, maxZ };
  }
}
