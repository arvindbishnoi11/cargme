#!/usr/bin/env node
/**
 * Cargme Grand Prix — tiny full-stack server (zero dependencies).
 * Serves the static game + a JSON leaderboard API persisted to data/leaderboard.json.
 *
 *   node server.js  [port=8080]
 *   GET  /api/leaderboard        -> top laps  { entries: [{name, lapMs, car, at}] }
 *   POST /api/leaderboard        -> body {name, lapMs, car}  (adds + prunes to top 100)
 *   GET  /api/health             -> {ok:true}
 *
 * The game auto-detects the API: if unreachable it falls back to localStorage.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || process.env.PORT || 8080);
const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const LB = path.join(DATA, 'leaderboard.json');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
};

function readLB() {
  try { return JSON.parse(fs.readFileSync(LB, 'utf8')); }
  catch { return { entries: [] }; }
}
function writeLB(db) {
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(LB, JSON.stringify(db));
}

function serveStatic(req, res) {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('{"ok":true}');
  }
  if (url === '/api/leaderboard') {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(readLB()));
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 1e5) req.destroy(); });
      req.on('end', () => {
        try {
          const { name, lapMs, car } = JSON.parse(body);
          if (!name || !Number.isFinite(lapMs) || lapMs <= 0) throw new Error('bad input');
          const db = readLB();
          db.entries.push({ name: String(name).slice(0, 24), lapMs: Math.round(lapMs), car: String(car || '').slice(0, 32), at: Date.now() });
          db.entries.sort((a, b) => a.lapMs - b.lapMs);
          db.entries = db.entries.slice(0, 100);
          writeLB(db);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: true, rank: db.entries.findIndex(e => e.lapMs === Math.round(lapMs)) + 1 }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: false, error: e.message }));
        }
      });
      return;
    }
  }
  serveStatic(req, res);
});

server.listen(PORT, () => console.log(`Cargme Grand Prix server → http://localhost:${PORT}`));
