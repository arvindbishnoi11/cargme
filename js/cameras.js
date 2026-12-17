// 5 camera positions: CHASE, CLOSE, HOOD, SKY CAM, TRACKSIDE.
import * as THREE from 'three';
import { CAMERAS, CONFIG } from './config.js';

export class CameraSys {
  constructor(camera, track) {
    this.cam = camera;
    this.track = track;
    this.mode = 0;
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.orbitT = 0;
    this.tvIdx = -1;
  }
  toggle() {
    this.mode = (this.mode + 1) % CAMERAS.length;
    return CAMERAS[this.mode];
  }
  name() { return CAMERAS[this.mode]; }
  snap(car) {
    const F = new THREE.Vector3(Math.sin(car.heading), 0, Math.cos(car.heading));
    this.pos.copy(car.container.position).addScaledVector(F, -10.5).add(new THREE.Vector3(0, 4.4, 0));
    this.look.copy(car.container.position).addScaledVector(F, 5);
    this.cam.position.copy(this.pos);
    this.cam.lookAt(this.look);
  }

  update(dt, car, width, height) {
    const F = new THREE.Vector3(Math.sin(car.heading), 0, Math.cos(car.heading));
    const R = new THREE.Vector3(F.z, 0, -F.x);
    const cp = car.container.position;
    const desired = new THREE.Vector3();
    const lookAt = new THREE.Vector3();
    let lerpK = 5.5;
    let up = new THREE.Vector3(0, 1, 0);

    switch (this.mode) {
      case 0: { // CHASE — behind, above, clamped above ground
        desired.copy(cp).addScaledVector(F, -10.5).addScaledVector(R, 0).add(new THREE.Vector3(0, 4.4, 0));
        lookAt.copy(cp).addScaledVector(F, 5).add(new THREE.Vector3(0, 1.6, 0));
        break;
      }
      case 1: { // CLOSE — tight bumper chase
        desired.copy(cp).addScaledVector(F, -6.2).add(new THREE.Vector3(0, 2.6, 0));
        lookAt.copy(cp).addScaledVector(F, 6).add(new THREE.Vector3(0, 1.2, 0));
        lerpK = 7.5;
        break;
      }
      case 2: { // HOOD — cockpit
        desired.copy(cp).addScaledVector(F, 1.4).add(new THREE.Vector3(0, 1.75, 0));
        lookAt.copy(cp).addScaledVector(F, 24).add(new THREE.Vector3(0, 2.4, 0));
        lerpK = 14;
        break;
      }
      case 3: { // SKY CAM — top down, heading up on screen
        desired.copy(cp).add(new THREE.Vector3(0, 62, 0)).addScaledVector(F, -14);
        lookAt.copy(cp).addScaledVector(F, 8);
        up = F.clone();
        lerpK = 4.5;
        break;
      }
      case 4: { // TRACKSIDE — nearest trackside mount
        // pick a route point ~90 ahead of car as the camera mount
        const N = this.track.N;
        const mountI = (car.idx + 90) % N;
        const mp = this.track.path[mountI];
        const rx = mp.tan[1], rz = -mp.tan[0];
        desired.set(mp.x + rx * (this.track.halfW + 10), mp.y + 6.5, mp.z + rz * (this.track.halfW + 10));
        lookAt.copy(cp).add(new THREE.Vector3(0, 1.5, 0));
        lerpK = 3.2;
        break;
      }
    }

    // smooth
    const k = Math.min(1, lerpK * dt);
    this.pos.lerp(desired, k);
    this.look.lerp(lookAt, Math.min(1, lerpK * dt * 1.4));

    // never below ground
    const gh = this.track.heightAt(this.pos.x, this.pos.z, this.pos.y);
    if (gh !== null && this.pos.y < gh + 1.3 && this.mode !== 3) this.pos.y = gh + 1.3;

    this.cam.position.copy(this.pos);
    this.cam.up.copy(up);
    this.cam.lookAt(this.look);
    if (this.mode === 2) { // slight hood shake with speed
      const sp = Math.abs(car.speed) / CONFIG.vMax * 0.5;
      this.cam.rotation.z += Math.sin(performance.now() * 0.02) * sp * 0.004;
    }
  }
}
