import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { createHandler } from '../worker.mjs';

export function makeMemoryStore() {
  const files = new Map();
  return {
    async checkPrivate() {},
    async read(shard) {
      const data = files.get(shard);
      return data ? structuredClone(data) : { sha: null, slots: {} };
    },
    async write(shard, slots, sha) {
      if ((files.get(shard)?.sha ?? null) !== sha) return false;
      files.set(shard, { slots: structuredClone(slots), sha: randomUUID() });
      return true;
    }
  };
}

export function startPreview(port = 8787) {
  const origin = 'http://127.0.0.1:' + port;
  const root = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '');
  const memory = makeMemoryStore();
  const handle = createHandler({ storage: () => memory });
  const types = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.html': 'text/html' };
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, origin);
      if (url.pathname.startsWith('/api/')) {
        const isGet = ['GET', 'HEAD'].includes(req.method);
        const request = new Request(url, {
          method: req.method, headers: req.headers,
          ...(!isGet ? { duplex: 'half', body: Readable.toWeb(req) } : {})
        });
        const response = await handle(request, { FRONTEND_ORIGINS: origin });
        res.writeHead(response.status, Object.fromEntries(response.headers));
        if (response.body) Readable.fromWeb(response.body).pipe(res);
        else res.end();
        return;
      }
      if (url.pathname.split('/').some((part) => part.startsWith('.'))) {
        res.writeHead(404).end();
        return;
      }
      const path = resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
      if (!path.startsWith(root + sep) || !(await stat(path)).isFile()) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': (types[extname(path)] || 'text/plain') + '; charset=utf-8' });
      if (basename(path) === 'index.html') {
        const html = await readFile(path, 'utf8');
        res.end(html.replace('name="practice-cloud-api" content=""', 'name="practice-cloud-api" content="' + origin + '"'));
      } else createReadStream(path).pipe(res);
    } catch {
      if (!res.headersSent) res.writeHead(404);
      res.end();
    }
  }).listen(port, '127.0.0.1', () => console.log('本地体验入口：' + origin));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startPreview(Number(process.env.PREVIEW_PORT || 8787));
}
