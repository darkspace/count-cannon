import { createServer, type RequestListener } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { WebSocketServer, type WebSocket } from 'ws';
import { TICK_RATE } from '../shared/constants.ts';
import { Lobby } from './lobby.ts';
import { initPhysics } from './physics.ts';

const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT ?? 3000);
/** 0.0.0.0 lets other devices on the network join. Use 127.0.0.1 to keep the game to this computer. */
const host = process.env.HOST ?? '0.0.0.0';

await initPhysics();
const lobby = new Lobby();
const http = createServer();
http.on('request', dev ? await viteHandler() : staticHandler(fileURLToPath(new URL('./client', import.meta.url))));

const wss = new WebSocketServer({ noServer: true, maxPayload: 2048 });
http.on('upgrade', (req, socket, head) => {
  // Vite's own live-reload socket shares this server in development.
  if (req.url?.split('?')[0] === '/ws') wss.handleUpgrade(req, socket, head, ws => { alive.add(ws); lobby.connect(ws); ws.on('pong', () => alive.add(ws)); });
  else if (!dev) socket.destroy();
});

/** Drops connections that stop answering, so a lost tablet does not hold up a match. */
const alive = new WeakSet<WebSocket>();
setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.has(ws)) { ws.terminate(); continue; }
    alive.delete(ws);
    ws.ping();
  }
}, 8000);

const step = 1000 / TICK_RATE;
let next = performance.now();
setInterval(() => {
  const now = performance.now();
  if (now - next > 250) next = now - step; // After a stall, skip ahead instead of racing to catch up.
  while (next <= now) { lobby.tick(); next += step; }
}, 4);

http.listen(port, host, () => console.log(`Count Cannon is ready: http://localhost:${port}`));

async function viteHandler(): Promise<RequestListener> {
  const { createServer: createVite } = await import('vite');
  const vite = await createVite({ server: { middlewareMode: true, hmr: { server: http } }, appType: 'spa' });
  return vite.middlewares as RequestListener;
}

/** Serves the built client from memory. Only files found at start-up can ever be served. */
function staticHandler(root: string): RequestListener {
  const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
  const files = new Map<string, { raw: Buffer; gz: Buffer; type: string }>();
  for (const f of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    const path = join(f.parentPath, f.name);
    const raw = readFileSync(path);
    files.set('/' + relative(root, path).split(sep).join('/'), { raw, gz: gzipSync(raw), type: types[extname(path)] ?? 'application/octet-stream' });
  }
  return (req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    if (path === '/health') { res.end('ok'); return; }
    const file = files.get(path === '/' ? '/index.html' : path);
    if (!file) { res.writeHead(404).end('Not found'); return; }
    const gzip = /\bgzip\b/.test(String(req.headers['accept-encoding']));
    res.writeHead(200, {
      'content-type': file.type, vary: 'accept-encoding', 'x-content-type-options': 'nosniff',
      'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      ...(gzip && { 'content-encoding': 'gzip' }),
    });
    res.end(req.method === 'HEAD' ? undefined : gzip ? file.gz : file.raw);
  };
}
