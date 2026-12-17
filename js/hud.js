// HUD updates, minimap, toasts, standings.
import { CONFIG } from './config.js';

export class HUD {
  constructor() {
    this.el = {
      hud: document.getElementById('hud'),
      lap: document.getElementById('lap-val'),
      pos: document.getElementById('pos-val'),
      time: document.getElementById('time-val'),
      best: document.getElementById('best-val'),
      speed: document.getElementById('speed-num'),
      gear: document.getElementById('gear-box'),
      fill: document.getElementById('speed-fill'),
      wrong: document.getElementById('wrongway'),
      toast: document.getElementById('toast'),
      camtoast: document.getElementById('camtoast'),
      minimap: document.getElementById('minimap'),
    };
    this.mapCtx = this.el.minimap.getContext('2d');
    this.bounds = null;
    this.toastT = 0;
    this.camT = 0;
  }

  fmt(t) {
    if (!t || t <= 0) return '--:--.-';
    const m = Math.floor(t / 60);
    const s = t - m * 60;
    return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
  }

  setBounds(b) {
    this.bounds = b;
    const c = this.el.minimap;
    this.scale = Math.min(
      (c.width - 20) / (b.maxX - b.minX),
      (c.height - 20) / (b.maxZ - b.minZ)
    );
    this.ox = (c.width - (b.maxX - b.minX) * this.scale) / 2;
    this.oy = (c.height - (b.maxZ - b.minZ) * this.scale) / 2;
  }
  toMap(x, z) {
    const b = this.bounds;
    return [
      this.ox + (x - b.minX) * this.scale,
      this.oy + (z - b.minZ) * this.scale,
    ];
  }

  update(cars, player, camName) {
    const e = this.el;
    e.lap.textContent = `${Math.min(player.lap, CONFIG.laps)}/${CONFIG.laps}`;
    e.speed.textContent = Math.round(Math.abs(player.speed) * 3.6);
    e.gear.textContent = player.speed < -0.5 ? 'R' : (Math.abs(player.speed) < 0.5 ? 'N' : Math.min(6, 1 + Math.floor(Math.abs(player.speed) / 11)));
    e.fill.style.width = `${Math.min(100, Math.abs(player.speed) / 62 * 100)}%`;
    e.wrong.classList.toggle('hidden', !player.wrongWay || player.finished);
    // times
    const t = player.finished ? player.finishTime : (performance.now() / 1000 - player.totalStart);
    e.time.textContent = this.fmt(t);
    e.best.textContent = this.fmt(player.bestLap);
    // positions
    const sorted = [...cars].sort((a, b) => b.raceProgress() - a.raceProgress());
    const p = sorted.indexOf(player) + 1;
    e.pos.textContent = `${p}/${cars.length}`;
    // minimap
    if (this.bounds) this.drawMap(cars, player);
    // toasts
    if (this.toastT > 0) {
      this.toastT -= 1 / 60;
      if (this.toastT <= 0) e.toast.classList.add('hidden');
    }
    if (this.camT > 0) {
      this.camT -= 1 / 60;
      if (this.camT <= 0) e.camtoast.classList.add('hidden');
    }
  }

  toast(msg) {
    const e = this.el;
    e.toast.textContent = msg;
    e.toast.classList.remove('hidden');
    this.toastT = 2.2;
  }
  camToast(msg) {
    const e = this.el;
    e.camtoast.textContent = `CAM: ${msg}`;
    e.camtoast.classList.remove('hidden');
    this.camT = 1.6;
  }

  drawMap(cars, player) {
    const c = this.el.minimap, g = this.mapCtx;
    g.clearRect(0, 0, c.width, c.height);
    // route
    g.strokeStyle = 'rgba(255,255,255,.75)';
    g.lineWidth = 3;
    g.beginPath();
    const path = this.trackPath;
    for (let i = 0; i < path.length; i += 4) {
      const [mx, my] = this.toMap(path[i][0], path[i][1]);
      if (i === 0) g.moveTo(mx, my); else g.lineTo(mx, my);
    }
    g.closePath();
    g.stroke();
    // start line
    const [sx, sy] = this.toMap(path[this.startIdx][0], path[this.startIdx][1]);
    g.fillStyle = '#fff';
    g.fillRect(sx - 3, sy - 3, 6, 6);
    // cars
    for (const car of cars) {
      const [mx, my] = this.toMap(car.pos.x, car.pos.z);
      g.beginPath();
      g.arc(mx, my, car === player ? 5 : 3.5, 0, 7);
      g.fillStyle = car === player ? '#ffb300' : car.cfg.color;
      g.fill();
      if (car === player) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke(); }
    }
  }
}
