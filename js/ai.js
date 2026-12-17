// AI: pure-pursuit route follower with curvature-based speed.
export class AIController {
  constructor(car, skill = 1.0) {
    this.car = car;
    this.skill = skill; // 0.85 .. 1.05
    this.lookahead = 16;
    this.lane = (Math.random() * 2 - 1) * 3.2;
    this.throttle = 0; this.brake = 0; this.steer = 0;
  }

  step(dt, rubberBand = 1) {
    const car = this.car, tr = car.track, N = tr.N;
    car.idx = tr.nearestIdx(car.pos.x, car.pos.z, car.idx);
    const li = (car.idx + this.lookahead) % N;
    const tp = tr.path[li];
    // lane offset
    const rx = tp.tan[1], rz = -tp.tan[0];
    const tx = tp.x + rx * this.lane, tz = tp.z + rz * this.lane;
    // steer toward target (heading error)
    const dx = tx - car.pos.x, dz = tz - car.pos.z;
    const targetA = Math.atan2(dx, dz);
    let err = targetA - car.heading;
    while (err > Math.PI) err -= 2 * Math.PI;
    while (err < -Math.PI) err += 2 * Math.PI;
    // heading decrease = right turn; err<0 means target heading smaller → steer right (+)
    this.steer = Math.max(-1, Math.min(1, -err * 2.6));

    // speed control
    const vTarget = Math.min(
      tr.path[car.idx].v * this.skill * rubberBand,
      56 * this.skill * rubberBand
    );
    const sp = car.speed;
    this.throttle = sp < vTarget ? 1 : 0;
    this.brake = sp > vTarget + 4 ? 1 : 0;
    if (Math.abs(err) > 0.7) { this.throttle = Math.min(this.throttle, 0.35); this.brake = Math.max(this.brake, 0.4); }
    return this;
  }
}
