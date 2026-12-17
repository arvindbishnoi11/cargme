// Layout-independent input (event.code = physical keys, AZERTY-safe).
// Steering is NOT inverted: ArrowRight/KeyD = turn right.
import { CONFIG } from './config.js';

const down = new Set();
export const input = {
  throttle: 0, brake: 0, steer: 0, handbrake: false,
  cameraToggle: false, reset: false, muteToggle: false, pauseToggle: false,
  anyKey: false,
};

const CODE_ACTIONS = {
  // physical key codes — same physical position works on QWERTY & AZERTY
  ArrowUp: 'throttleOn', KeyW: 'throttleOn',
  ArrowDown: 'brakeOn', KeyS: 'brakeOn',
  ArrowLeft: 'steerLeft', KeyA: 'steerLeft',
  ArrowRight: 'steerRight', KeyD: 'steerRight',
  Space: 'handbrake',
};

function refresh() {
  input.throttle = (down.has('ArrowUp') || down.has('KeyW')) ? 1 : 0;
  input.brake = (down.has('ArrowDown') || down.has('KeyS')) ? 1 : 0;
  // right = +1 (clockwise heading decrease in our model) — verified non-inverted
  let s = 0;
  if (down.has('ArrowRight') || down.has('KeyD')) s += 1;
  if (down.has('ArrowLeft') || down.has('KeyA')) s -= 1;
  input.steer = s;
  input.handbrake = down.has('Space');
}

export function initInput(onAnyKey) {
  window.addEventListener('keydown', (e) => {
    if (e.repeat) { e.preventDefault(); return; }
    const c = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(c)) e.preventDefault();
    down.add(c);
    refresh();
    if (c === 'KeyC') input.cameraToggle = true;
    if (c === 'KeyR') input.reset = true;
    if (c === 'KeyM') input.muteToggle = true;
    if (c === 'KeyP') input.pauseToggle = true;
    if (c === 'KeyF') toggleFullscreen();
    if (onAnyKey) { input.anyKey = true; onAnyKey(c); }
  });
  window.addEventListener('keyup', (e) => {
    down.delete(e.code);
    refresh();
  });
  window.addEventListener('blur', () => { down.clear(); refresh(); });
}

export function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen().catch(() => {});
}

// touch
const touch = { left: false, right: false, gas: false, brake: false };
export function initTouch() {
  const bind = (id, key) => {
    const el = document.getElementById(id);
    if (!el) return;
    const on = (e) => { e.preventDefault(); touch[key] = true; refreshTouch(); };
    const off = (e) => { e.preventDefault(); touch[key] = false; refreshTouch(); };
    el.addEventListener('touchstart', on, { passive: false });
    el.addEventListener('touchend', off, { passive: false });
    el.addEventListener('touchcancel', off, { passive: false });
    el.addEventListener('mousedown', on);
    el.addEventListener('mouseup', off);
    el.addEventListener('mouseleave', off);
  };
  bind('t-left', 'left'); bind('t-right', 'right');
  bind('t-gas', 'gas'); bind('t-brake', 'brake');
}
function refreshTouch() {
  if (touch.left) input.steer = -1;
  else if (touch.right) input.steer = 1;
  else if (!down.size) input.steer = 0;
  input.throttle = touch.gas ? 1 : ((down.has('ArrowUp') || down.has('KeyW')) ? 1 : 0);
  input.brake = touch.brake ? 1 : ((down.has('ArrowDown') || down.has('KeyS')) ? 1 : 0);
}
export function isTouchDevice() {
  return ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
}
