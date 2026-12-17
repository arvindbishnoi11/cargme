// Global tuning + car roster
export const CONFIG = {
  laps: 3,
  // physics (units: 1 unit ≈ 1 m)
  vMax: 62,           // top speed u/s (~223 km/h displayed)
  vMaxReverse: -14,
  accel: 24,
  brake: 38,
  engineBrake: 4.5,
  drag: 0.0038,
  rollResist: 1.1,
  steerMax: 0.62,     // rad at low speed
  steerSpeedDrop: 0.28,
  gripF: 10.5,        // lateral grip
  driftGrip: 3.2,
  grassVMax: 16,
  grassGrip: 4.0,
  offRouteDist: 20,   // > this = off track
  lostDist: 42,       // > this = lost, auto-reset countdown
  carLen: 4.4,
  carWidth: 2.0,
};

// model files with per-car normalization overrides (tuned visually)
export const CARS = [
  {
    name: 'Corvette GS',
    file: '2010_chevrolet_corvette_grand_sport.glb',
    isPlayer: true,
    color: '#e03a3a',
    scale: 1.85,          // 4.45 long -> ~8.2
    yawOffset: 0,         // verified visually (rear view correct in chase cam)
    yLift: 0.05,
  },
  {
    name: 'Lamborghini Terzo',
    file: 'free__lamborghini_terzo_millennio.glb',
    isPlayer: false,
    color: '#ff8a1e',
    scale: 0.5,           // odd raw bounds (~16.5) — clamped at runtime
    yawOffset: Math.PI,
    yLift: 0.05,
  },
  {
    name: 'Jeep Gladiator',
    file: '2020_jeep_gladiator.glb',
    isPlayer: false,
    color: '#3f7f4f',
    scale: 1.42,          // 5.58 long -> ~7.9
    yawOffset: 0,
    yLift: 0.05,
  },
  {
    name: 'Corvette C7',
    file: 'chevrolet_corvette_stingray_coupe_z51_c7.glb',
    isPlayer: false,
    color: '#2f6fed',
    scale: 2.0,           // skinned model — clamped at runtime
    yawOffset: 0,
    yLift: 0.05,
  },
];

export const AI_NAMES = ['Rex Toro', 'Mia Skye', 'Ken Miles'];

// Sponsor texts for banners (existing panels + generated boards)
export const SPONSORS = [
  'CARGME GP', 'TURBO TYRES', 'NITRO COLA', 'APEX FUEL', 'MAX GRIP',
  'SKYLINE RACING', 'VELOCITA', 'PISTON & CO', 'REDLINE OIL', 'DRIFT KING',
];

export const CAMERAS = ['CHASE', 'CLOSE', 'HOOD', 'SKY CAM', 'TRACKSIDE'];
