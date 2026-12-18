// Cargme Grand Prix — main game loop & race state machine.
// CrazyGames guideline notes: fast skippable onboarding, gameplay-first start,
// layout-independent controls, no Escape dependence, moderate audio, mobile touch UI.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG, CARS, AI_NAMES, CAMERAS } from './config.js';
import { Track } from './track.js';
import { Car } from './car.js';
import { AIController } from './ai.js';
import { CameraSys } from './cameras.js';
import { HUD } from './hud.js';
import { AudioSys } from './audio.js';
import { input, initInput, initTouch, isTouchDevice } from './input.js';

const $ = (id) => document.getElementById(id);

// ---------- renderer / scene ----------
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87b5e0);
scene.fog = new THREE.Fog(0x9fc2e6, 320, 900);

const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.4, 2200);
camera.position.set(-360, 30, 470);

window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// lights
const hemi = new THREE.HemisphereLight(0xbfd6ee, 0x4a5a3a, 0.85);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2d9, 1.65);
sun.position.set(220, 320, 140);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 20;
sun.shadow.camera.far = 900;
sun.shadow.camera.left = -140; sun.shadow.camera.right = 140;
sun.shadow.camera.top = 140; sun.shadow.camera.bottom = -140;
sun.shadow.bias = -0.0006;
scene.add(sun);
scene.add(sun.target);

// ---------- state ----------
const State = { LOADING: 0, MENU: 1, COUNTDOWN: 2, RACING: 3, PAUSED: 4, FINISHED: 5 };
let state = State.LOADING;

const track = new Track();
const hud = new HUD();
const audio = new AudioSys();
let cams = null;
let player = null;
const aiCars = [];
const ais = [];
let raceTime = 0;
let countT = 0, countN = 3;
let finishedCount = 0;

// ---------- loading ----------
const ldFill = $('ld-fill'), ldStatus = $('ld-status');
function setLoad(p, msg) {
  ldFill.style.width = `${Math.round(p * 100)}%`;
  if (msg) ldStatus.textContent = msg;
}

async function boot() {
  try {
    await bootInner();
  } catch (err) {
    console.error('boot failed', err);
    // Never leave the player on a frozen loading screen (CrazyGames QA rule):
    // show a clear error + one-click retry instead of an infinite bar.
    setLoad(1, 'Loading failed — check your internet, then tap Retry.');
    const btn = document.createElement('button');
    btn.textContent = 'Retry';
    btn.style.cssText = 'margin-top:14px;padding:10px 34px;font-size:17px;letter-spacing:1px;border:none;border-radius:8px;background:#e8b32a;color:#1a1a1a;font-weight:700;cursor:pointer';
    btn.onclick = () => location.reload();
    const status = $('ld-status');
    status.insertAdjacentElement('afterend', btn);
    return;
  }
}

async function bootInner() {
  setLoad(0.02, 'Loading track model (9 MB)…');
  const trackObj = await track.loadModel((p) => setLoad(0.02 + p * 0.58));
  setLoad(0.60, 'Baking track surfaces…');
  await new Promise(r => setTimeout(r, 30)); // let the progress bar paint
  track.bakeHeightmap(trackObj);
  setLoad(0.72, 'Mapping racing line…');
  await new Promise(r => setTimeout(r, 30));
  track.buildRoute();
  setLoad(0.76, 'Loading cars…');
  const loader = new GLTFLoader();
  // Load all cars in parallel — 3x faster than sequential on slow connections.
  const carObjs = CARS.map(cfg => new Car(cfg, track));
  let done = 0;
  await Promise.all(carObjs.map(car =>
    car.load(loader).catch(err => console.error('car load fail', car.cfg.file, err))
      .finally(() => { done++; setLoad(0.76 + done / CARS.length * 0.22, `Cars ${done}/${CARS.length}`); })
  ));
  player = carObjs.find(c => c.cfg.isPlayer && c.model) || carObjs.find(c => c.model) || carObjs[0];
  for (const c of carObjs) { if (c !== player) aiCars.push(c); }
  scene.add(track.group);
  player.container.traverse(o => { if (o.isMesh) o.castShadow = true; });
  scene.add(player.container);
  for (const c of aiCars) scene.add(c.container);

  // visuals
  setLoad(0.99, 'Building banners…');
  track.buildGates();
  track.buildStartGantry();
  track.buildBoards();
  track.applyPanelTexts();

  hud.trackPath = track.td.path;
  hud.startIdx = track.startIdx;
  hud.setBounds(track.mapPath());
  cams = new CameraSys(camera, track);

  setLoad(1, 'Ready!');
  setTimeout(() => { toMenu(); }, 350);
}

function toMenu() {
  state = State.MENU;
  $('loading').classList.add('hidden');
  $('results').classList.add('hidden');
  $('pause').classList.add('hidden');
  $('hud').classList.add('hidden');
  $('menu').classList.remove('hidden');
  // idle camera: slow orbit around start grid
  const p = track.path[track.startIdx];
  camera.position.set(p.x + 26, p.y + 9, p.z + 26);
  camera.lookAt(p.x, p.y + 2, p.z);
}

function startRace() {
  // reset cars onto grid: player at startIdx + small offset, staggered lanes
  const N = track.N;
  const grid = [
    { idx: (track.startIdx + N - 3) % N, lane: -3.2 },
    { idx: (track.startIdx + N - 7) % N, lane: 3.2 },
    { idx: (track.startIdx + N - 11) % N, lane: -3.2 },
    { idx: (track.startIdx + N - 15) % N, lane: 3.2 },
  ];
  player.place(grid[0].idx, grid[0].lane);
  player.lap = 1; player.lapsDone = 0; player.finished = false;
  player.bestLap = 0; player.lastLap = 0;
  player.nextGate = 1;
  player.lapStart = performance.now() / 1000 + 999; // invalid until GO
  track.setGateActive(1);
  track.gates.forEach(g => g.passed = false);
  const aiSkills = [1.0, 0.94, 0.88];
  aiCars.forEach((c, i) => {
    c.place(grid[i + 1].idx, grid[i + 1].lane);
    c.lap = 1; c.lapsDone = 0; c.finished = false; c.nextGate = 1;
    c.lapStart = performance.now() / 1000 + 999;
    if (!ais[i]) ais[i] = new AIController(c, aiSkills[i]);
    ais[i].lane = (i % 2 ? 3.2 : -3.2);
  });
  finishedCount = 0;
  raceTime = 0;
  $('menu').classList.add('hidden');
  $('results').classList.add('hidden');
  $('pause').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (isTouchDevice()) $('touch').classList.remove('hidden');
  // countdown
  cams.snap(player);
  state = State.COUNTDOWN;
  countN = 3; countT = 0;
  $('countdown').classList.remove('hidden');
  $('cd-num').textContent = '3';
  audio.resume();
  audio.beep(440, 0.22, 0.3, 'square');
}

function stepCountdown(dt) {
  countT += dt;
  const n = 3 - Math.floor(countT);
  if (n !== countN && n >= 0) {
    countN = n;
    if (n > 0) {
      $('cd-num').textContent = String(n);
      audio.beep(440, 0.2, 0.3, 'square');
    } else {
      $('cd-num').textContent = 'GO!';
      audio.beep(880, 0.4, 0.35, 'square');
      setTimeout(() => {
        $('countdown').classList.add('hidden');
        state = State.RACING;
        player.totalStart = performance.now() / 1000;
        player.lapStart = player.totalStart;
        aiCars.forEach(c => { c.totalStart = player.totalStart; c.lapStart = player.totalStart; });
      }, 650);
    }
  }
}

// ---------- lap/checkpoint logic ----------
function raceLogic(car) {
  const N = track.N;
  const start = track.startIdx;
  const gi = car.nextGate ?? 1;
  const now = performance.now() / 1000;
  const lapT = now - (car.lapStart || 0);
  // lap completion FIRST: crossing start line with all gates passed (gi === 0)
  const distToStart = track.idxDist(car.idx, start);
  let lapFired = false;
  if (distToStart < 5 && gi === 0 && lapT > 10) {
    car.lapsDone++;
    car.lastLap = lapT;
    if (!car.bestLap || lapT < car.bestLap) car.bestLap = lapT;
    car.lapStart = now;
    if (car.lapsDone >= CONFIG.laps) {
      car.finished = true;
      car.finishTime = now - car.totalStart;
      finishedCount++;
      if (car === player) finishRace();
      else hud.toast(`${car.cfg.name} finished!`);
    } else {
      if (car === player) {
        hud.toast(`LAP ${car.lapsDone + 1}/${CONFIG.laps}  ·  ${hud.fmt(lapT)}`);
        audio.beep(660, 0.15, 0.25);
        if (lapT < (Number(localStorage.getItem('cgp_best')) || 1e9)) {
          localStorage.setItem('cgp_best', String(lapT));
          hud.toast(`NEW BEST LAP  ·  ${hud.fmt(lapT)}`);
          audio.beep(990, 0.3, 0.3);
        }
      }
    }
    car.lap = car.lapsDone + 1;
    lapFired = true;
  }
  if (!lapFired) {
    // gate progression
    const gate = track.gates[gi];
    if (gate) {
      const d = track.idxDist(car.idx, gate.idx);
      if (d < 6) {
        car.nextGate = (gi + 1) % track.gates.length;
        if (car === player) track.setGateActive(car.nextGate);
      }
    }
  }
  // lost / fell: auto reset
  if ((car.farOff || car.fell) && car.resetT < 0) car.resetT = 2.2;
  if (car.resetT >= 0) {
    car.resetT -= 1 / 60;
    if (car.resetT <= 0) {
      car.resetT = -1;
      car.fell = false;
      car.resetToTrack();
      if (car === player) hud.toast('RESET TO TRACK');
    }
  }
}

function finishRace() {
  state = State.FINISHED;
  audio.engineOff();
  audio.beep(660, 0.2, 0.3); setTimeout(() => audio.beep(880, 0.3, 0.3), 200);
  const now = performance.now() / 1000;
  // order by progress/finish
  const entries = [player, ...aiCars].map(c => ({
    name: c === player ? 'YOU · ' + c.cfg.name : c.cfg.name,
    you: c === player,
    time: c.finished ? c.finishTime : now - c.totalStart,
    finished: c.finished,
    laps: c.lapsDone,
  }));
  entries.sort((a, b) => (b.finished - a.finished) || (a.finished ? a.time - b.time : b.laps - a.laps));
  const rows = entries.map((e, i) => `
    <div class="stand-row ${e.you ? 'you' : ''}">
      <span class="pos">${i + 1}</span><span class="name">${e.name}</span>
      <span class="tm">${e.finished ? hud.fmt(e.time) : 'DNF'}</span>
    </div>`).join('');
  $('res-standings').innerHTML = rows;
  const pos = entries.findIndex(e => e.you) + 1;
  $('res-title').innerHTML = pos === 1 ? 'YOU <span>WIN!</span>' : `FINISHED <span>P${pos}</span>`;
  $('res-best').textContent = `Best lap: ${hud.fmt(player.bestLap)}  ·  Total: ${hud.fmt(player.finishTime)}`;
  setTimeout(() => { $('results').classList.remove('hidden'); $('hud').classList.add('hidden'); }, 900);
}

// ---------- main loop ----------
const clock = new THREE.Clock();
let inputInitDone = false;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = performance.now() / 1000;

  // one-time input init (needs onAnyKey for menu skip)
  if (!inputInitDone) {
    inputInitDone = true;
    initInput(() => { audio.resume(); if (state === State.MENU) startRace(); });
    initTouch();
    $('btn-start').onclick = () => { audio.resume(); startRace(); };
    $('btn-resume').onclick = () => { state = State.RACING; $('pause').classList.add('hidden'); };
    $('btn-restart').onclick = () => { $('pause').classList.add('hidden'); startRace(); };
    $('btn-quitmenu').onclick = () => { audio.engineOff(); toMenu(); };
    $('btn-again').onclick = () => { startRace(); };
    $('btn-cam').onclick = () => toggleCam();
    $('btn-mute').onclick = () => toggleMute();
    $('btn-full').onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen().catch(() => {});
    };
  }

  if (input.pauseToggle) {
    input.pauseToggle = false;
    if (state === State.RACING) { state = State.PAUSED; $('pause').classList.remove('hidden'); audio.engineOff(); }
    else if (state === State.PAUSED) { state = State.RACING; $('pause').classList.add('hidden'); }
  }
  if (input.muteToggle) { input.muteToggle = false; toggleMute(); }
  if (input.cameraToggle) { input.cameraToggle = false; if (state === State.RACING) toggleCam(); }

  if (state === State.MENU) {
    const p = track.path[track.startIdx];
    const a = t * 0.25;
    camera.position.set(p.x + Math.sin(a) * 30, p.y + 11 + Math.sin(t * 0.5) * 1.5, p.z + Math.cos(a) * 30);
    camera.lookAt(p.x, p.y + 2, p.z);
  }

  if (state === State.COUNTDOWN) stepCountdown(dt);

  if (state === State.RACING || state === State.COUNTDOWN || state === State.PAUSED || state === State.FINISHED) {
    // player
    if (state === State.RACING) {
      const drive = !(player.finished);
      player.control(
        dt,
        drive ? input.throttle : 0,
        drive ? input.brake : 0,
        drive ? input.steer : 0,
        drive && input.handbrake
      );
      if (input.reset) { input.reset = false; player.resetToTrack(); hud.toast('RESET TO TRACK'); }
      raceLogic(player);
      // skid audio by lateral slip + handbrake
      audio.skidState(Math.min(1, Math.abs(player.vLat) / 9 + (input.handbrake && Math.abs(player.speed) > 8 ? 0.5 : 0)));
    }
    // AI
    if (state === State.RACING) {
      aiCars.forEach((c, i) => {
        const band = c.raceProgress() - player.raceProgress();
        const rb = band < -0.08 ? 1.09 : (band > 0.08 ? 0.94 : 1);
        const ctl = ais[i].step(dt, rb);
        c.control(dt, ctl.throttle, ctl.brake, ctl.steer, false);
        raceLogic(c);
      });
      // car-car soft collisions
      const all = [player, ...aiCars];
      for (let i = 0; i < all.length; i++)
        for (let j = i + 1; j < all.length; j++) {
          const a = all[i], b = all[j];
          const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
          const d = Math.hypot(dx, dz);
          if (d < 4.2 && d > 0.01) {
            const push = (4.2 - d) / 2;
            const nx = dx / d, nz = dz / d;
            a.pos.x -= nx * push; a.pos.z -= nz * push;
            b.pos.x += nx * push; b.pos.z += nz * push;
            a.speed *= 0.985; b.speed *= 0.985;
            a.vLat -= nx * 2; b.vLat += nx * 2;
          }
        }
    }
    // sync meshes
    player.syncMesh(1);
    aiCars.forEach(c => c.syncMesh(1));

    // camera
    if (cams && state !== State.MENU) {
      cams.update(dt, player, innerWidth, innerHeight);
      sun.target.position.copy(player.pos);
      sun.position.set(player.pos.x + 220, player.pos.y + 320, player.pos.z + 140);
    }

    // HUD
    if (state === State.RACING || state === State.COUNTDOWN || state === State.FINISHED) hud.update([player, ...aiCars], player, cams ? cams.name() : '');
    // engine audio
    if (state === State.RACING) audio.engineState(Math.abs(player.speed) / CONFIG.vMax, input.throttle, player.offroad);
  }

  renderer.render(scene, camera);
}

function toggleCam() {
  const n = cams.toggle();
  hud.camToast(`${n} (${cams.mode + 1}/${CAMERAS.length})`);
  audio.beep(520, 0.08, 0.15);
}
function toggleMute() {
  audio.setMuted(!audio.muted);
  $('btn-mute').textContent = audio.muted ? 'MUTED' : 'SOUND';
  hud.camToast(audio.muted ? 'SOUND OFF' : 'SOUND ON');
}

// CrazyGames polish: auto-pause when the tab loses focus (fair play + battery)
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state === State.RACING) {
    state = State.PAUSED;
    $('pause').classList.remove('hidden');
    audio.engineOff();
  }
});

// debug/testing hooks (harmless in production)
window.GAME = { get player(){return player;}, get track(){return track;}, get cams(){return cams;}, get scene(){return scene;}, get camera(){return camera;}, get state(){return state;}, get aiCars(){return aiCars;}, startRace };
animate();
boot();
