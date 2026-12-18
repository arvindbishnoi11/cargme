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
 * Static serving is optimized for slow/unstable connections:
 *   - gzip (Content-Encoding) for text AND .glb payloads (30-70% smaller over the wire)
 *   - ETag + If-None-Match -> 304 (repeat loads cost almost nothing)
 *   - Cache-Control so the browser keeps assets between refreshes
 *   - in-memory hot cache so repeat requests never touch the disk
 * The game auto-detects the API: if unreachable it falls back to localStorage.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const PORT = Number(process.argv[2] || process.env.PORT || 8080);
const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const LB = path.join(DATA, 'leaderboard.json');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
};

// ---------- static cache: file -> { buf, gz, etag, type, cc, mtime, size } ----------
const cache = new Map();
function cacheEntry(file) {
  const st = fs.statSync(file); // throws -> caller returns 404
  let e = cache.get(file);
  if (e && e.mtime === st.mtimeMs && e.size === st.size) return e;
  const buf = fs.readFileSync(file);
  const ext = path.extname(file);
  const type = MIME[ext] || 'application/octet-stream';
  const gz = (ext === '.html' || ext === '.js' || ext === '.css' || ext === '.json' || ext === '.svg' || ext === '.glb')
    ? zlib.gzipSync(buf, { level: 6 }) : null;
  const etag = '"' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20) + '"';
  // vendored files & models rarely change; code revalidates every request (304 is cheap)
  const cc = file.includes('/vendor/') || ext === '.glb' ? 'public, max-age=3600' : 'no-cache';
  e = { buf, gz, etag, type, cc, mtime: st.mtimeMs, size: st.size };
  if (cache.size > 60) cache.clear();
  cache.set(file, e);
  return e;
}

function serveStatic(req, res) {
  let p;
  try { p = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); return res.end('bad url'); }
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
  let e;
  try { e = cacheEntry(file); } catch {
    res.writeHead(404); return res.end('not found');
  }
  const headers = {
    'Content-Type': e.type,
    'Cache-Control': e.cc,
    'ETag': e.etag,
    'Vary': 'Accept-Encoding',
    'Accept-Ranges': 'none',
  };
  if (req.headers['if-none-match'] === e.etag || req.headers['if-none-match'] === '*') {
    res.writeHead(304, headers);
    return res.end();
  }
  const canGz = e.gz && String(req.headers['accept-encoding'] || '').includes('gzip');
  headers['Content-Length'] = (canGz ? e.gz : e.buf).length;
  if (canGz) headers['Content-Encoding'] = 'gzip';
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  res.end(canGz ? e.gz : e.buf);
}

function readLB() {
  try { return JSON.parse(fs.readFileSync(LB, 'utf8')); }
  catch { return { entries: [] }; }
}
function writeLB(db) {
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(LB, JSON.stringify(db));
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
