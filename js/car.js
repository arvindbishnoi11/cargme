// Car: arcade physics + model rigging.
// heading a: forward = (sin a, 0, cos a). Turning RIGHT (steer +1) DECREASES a
// => verified non-inverted: right key turns car to its right.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG } from './config.js';

export class Car {
  constructor(cfg, track) {
    this.cfg = cfg;
    this.track = track;
    this.container = new THREE.Group();
    this.model = null;
    this.scaleFix = 1;
    // physics state
    this.pos = new THREE.Vector3();
    this.heading = 0;
    this.speed = 0;
    this.vLat = 0;
    this.groundY = 0;
    this.pitch = 0; this.roll = 0;
    this.offroad = false;
    this.drift = 0;
    // race state
    this.idx = 0;
    this.lap = 1;
    this.progress = 0;      // 0..1 within lap
    this.lapsDone = 0;
    this.finished = false;
    this.finishTime = 0;
    this.lapStart = 0;
    this.lastLap = 0;
    this.bestLap = 0;
    this.totalStart = 0;
    this.wrongWayT = 0;
    this.resetT = -1;
  }

  load(loader) {
    return new Promise((res, rej) => {
      loader.load(this.cfg.file, (gltf) => {
        const m = gltf.scene;
        m.updateMatrixWorld(true); // bake node transforms first
        // universal two-pass normalization: force the car to ~8.2 units long
        const box = new THREE.Box3().setFromObject(m);
        const size = box.getSize(new THREE.Vector3());
        const rawLen = Math.max(size.z, size.x, size.y);
        let scale = (rawLen > 0.005 && rawLen < 500) ? 8.2 / rawLen : this.cfg.scale;
        scale = Math.min(scale, 400);
        m.scale.setScalar(scale);
        m.rotation.y = this.cfg.yawOffset;
        m.updateMatrixWorld(true);
        const box2 = new THREE.Box3().setFromObject(m);
        const size2 = box2.getSize(new THREE.Vector3());
        const len2 = Math.max(size2.z, size2.x, size2.y);
        if (len2 > 0.005 && len2 < 500 && Math.abs(len2 - 8.2) > 0.4) {
          scale = Math.min(scale * (8.2 / len2), 600);
          m.scale.setScalar(scale);
        }
        this.scaleFix = scale;
        m.scale.setScalar(scale);
        m.rotation.y = this.cfg.yawOffset;
        m.updateMatrixWorld(true);
        const liftBox = new THREE.Box3().setFromObject(m);
        m.position.y -= liftBox.min.y;
        m.position.y += this.cfg.yLift;
        m.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
        this.container.add(m);
        this.model = m;
        res(this);
      }, undefined, rej);
    });
  }

  place(idx, lateral) {
    const p = this.track.path[idx];
    const rx = p.tan[1], rz = -p.tan[0];
    this.pos.set(p.x + rx * lateral, p.y, p.z + rz * lateral);
    this.heading = Math.atan2(p.tan[0], p.tan[1]);
    this.speed = 0; this.vLat = 0;
    this.idx = idx;
    this.groundY = p.y;
    this.syncMesh(1);
  }

  resetToTrack() {
    const p = this.track.path[this.idx];
    this.pos.set(p.x, p.y, p.z);
    this.heading = Math.atan2(p.tan[0], p.tan[1]);
    this.speed = 6; this.vLat = 0;
    this.groundY = p.y;
    this.syncMesh(1);
  }

  control(dt, throttle, brake, steer, handbrake) {
    const cfg = CONFIG;
    // off-track handling
    this.idx = this.track.nearestIdx(this.pos.x, this.pos.z, this.idx);
    const lat = this.track.lateralOffset(this.pos.x, this.pos.z, this.idx);
    const offDist = Math.abs(lat);
    this.offroad = offDist > cfg.offRouteDist;
    this.farOff = offDist > cfg.lostDist;

    // steering: speed-sensitive
    const sp = Math.abs(this.speed);
    const steerAmt = cfg.steerMax / (1 + sp * cfg.steerSpeedDrop);
    const steerRate = steerAmt * steer * dt * 6.2 * Math.min(1, 0.3 + sp / 14);
    // drift factor reduces lateral grip
    this.drift = Math.max(0, this.drift - dt * 2.2);
    if (handbrake && sp > 8) this.drift = Math.min(1, this.drift + dt * 3.4);

    // heading change ONLY when moving (right key decreases heading)
    const dir = this.speed >= 0 ? 1 : -1;
    this.heading -= steerRate * dir * Math.min(1, sp / 6);

    // longitudinal
    let acc = 0;
    if (throttle > 0) acc = cfg.accel * (1 - sp / cfg.vMax * 0.85) * throttle;
    if (brake > 0) {
      if (this.speed > 0.5) acc -= cfg.brake * brake;
      else acc -= cfg.accel * 0.55 * brake; // reverse
    }
    if (throttle === 0 && brake === 0) acc -= Math.sign(this.speed) * cfg.engineBrake;
    // off-track penalty
    const vcap = this.offroad ? cfg.grassVMax : cfg.vMax;
    if (this.offroad && sp > vcap) acc -= (sp - vcap) * 2.2;
    acc -= cfg.drag * this.speed * Math.abs(this.speed) * (sp * 0.12 + 1);
    acc -= Math.sign(this.speed) * cfg.rollResist;
    this.speed += acc * dt;
    if (this.speed > vcap && this.speed > 0) this.speed = Math.max(vcap, this.speed - 40 * dt);
    this.speed = Math.max(this.speed, cfg.vMaxReverse);

    // lateral slip (drift visual + slight understeer at speed)
    const grip = this.offroad ? cfg.grassGrip : (handbrake ? cfg.driftGrip : cfg.gripF);
    const targetLat = 0;
    this.vLat += (-this.vLat) * Math.min(1, grip * dt);
    this.vLat += steer * sp * 0.16 * (handbrake ? 1.6 : 0.4) * dt * 10 * 0.14;
    if (Math.abs(this.vLat) > 12) this.vLat = Math.sign(this.vLat) * 12;

    // integrate position
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const rxv = fz, rzv = -fx; // right vector
    this.pos.x += (fx * this.speed + rxv * this.vLat) * dt;
    this.pos.z += (fz * this.speed + rzv * this.vLat) * dt;

    // ground follow (multi-layer: stay on current surface)
    const gh = this.track.heightAt(this.pos.x, this.pos.z, this.groundY + 0.5);
    if (gh !== null) {
      if (gh < this.groundY - 7 && this.speed > 20) {
        // launched off a lip: ballistic fall
        this.vy = (this.vy || 0) - 22 * dt;
        this.pos.y += this.vy * dt;
        if (this.pos.y <= gh) { this.pos.y = gh; this.vy = 0; }
        this.groundY = gh;
      } else {
        this.pos.y = THREE.MathUtils.lerp(this.pos.y, gh, Math.min(1, 14 * dt));
        this.groundY = gh;
        this.vy = 0;
      }
    } else if (this.pos.y < this.groundY - 14) {
      this.fell = true;
    }
    if (this.pos.y < this.groundY - 0.6) this.pos.y = Math.max(this.pos.y, this.groundY - 2.5);

    // slope pitch/roll from 4-point sampling
    const d = 1.7;
    const hf = this.track.heightAt(this.pos.x + fx * d, this.pos.z + fz * d, this.groundY);
    const hb = this.track.heightAt(this.pos.x - fx * d, this.pos.z - fz * d, this.groundY);
    const hr = this.track.heightAt(this.pos.x + rxv * 1.1, this.pos.z + rzv * 1.1, this.groundY);
    const hl = this.track.heightAt(this.pos.x - rxv * 1.1, this.pos.z - rzv * 1.1, this.groundY);
    const tp = (hf !== null && hb !== null) ? Math.atan2(hf - hb, d * 2) : 0;
    const tr = (hr !== null && hl !== null) ? Math.atan2(hr - hl, 2.2) : 0;
    this.pitch = THREE.MathUtils.lerp(this.pitch, -tp * 0.85, Math.min(1, 10 * dt));
    this.roll = THREE.MathUtils.lerp(this.roll, tr * 0.8, Math.min(1, 10 * dt));

    // wrong way: velocity against route tangent
    const p = this.track.path[this.idx];
    const align = fx * p.tan[0] + fz * p.tan[1];
    this.wrongWay = align < -0.4 && sp > 6;
  }

  syncMesh(lerp = 1) {
    this.container.position.copy(this.pos);
    const target = new THREE.Euler(this.pitch, this.heading, this.roll, 'YXZ');
    if (lerp >= 1) this.container.rotation.copy(target);
    else this.container.rotation.set(
      THREE.MathUtils.lerp(this.container.rotation.x, target.x, lerp),
      THREE.MathUtils.lerp(this.container.rotation.y, target.y, lerp),
      THREE.MathUtils.lerp(this.container.rotation.z, target.z, lerp)
    );
  }

  // race progress (for standings): laps + fractional progress
  raceProgress() {
    const N = this.track.N;
    const prog = (this.idx - this.track.startIdx + N) % N / N;
    return this.lapsDone + prog;
  }
}
