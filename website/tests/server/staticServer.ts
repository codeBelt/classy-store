/**
 * Serves the static export for the page tests, as GitHub Pages serves it under
 * `/classy-store/`: a folder answers with its `index.html`, and a folder asked
 * for without its trailing slash is redirected to it. Python's `http.server`,
 * used before, dropped connections when the machine was busy, and the page
 * tests then failed at random.
 */
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {createServer} from 'node:http';
import {extname, join, normalize} from 'node:path';

const [root, port] = [process.argv[2], Number(process.argv[3])];
if (!root || !port) throw new Error('usage: staticServer.ts <root> <port>');

const types: Record<string, string> = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.md': 'text/markdown; charset=utf-8',
  '.mdx': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
};

async function kind(path: string): Promise<'file' | 'folder' | undefined> {
  try {
    const found = await stat(path);
    return found.isDirectory() ? 'folder' : 'file';
  } catch {
    return undefined;
  }
}

createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const relative = normalize(decodeURIComponent(url.pathname));
  let path = join(root, relative);
  let found = relative.startsWith('..') ? undefined : await kind(path);
  if (found === 'folder') {
    if (!url.pathname.endsWith('/')) {
      response.writeHead(301, {location: `${url.pathname}/${url.search}`});
      response.end();
      return;
    }
    path = join(path, 'index.html');
    found = await kind(path);
  }
  if (found !== 'file') {
    response.writeHead(404);
    response.end();
    return;
  }
  response.writeHead(200, {
    'content-type': types[extname(path)] ?? 'application/octet-stream',
  });
  createReadStream(path).pipe(response);
}).listen(port, '127.0.0.1');
