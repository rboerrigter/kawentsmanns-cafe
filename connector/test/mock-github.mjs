// Nachbau der benötigten GitHub-REST-Endpunkte für Tests, im Speicher, ausgehend von den echten Website-Dateien.
// Zusätzlich liefert /site/... den aktuellen Stand als statische Website aus.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function startMock({ root, port, include }) {
  const blobs = new Map(); // sha -> Buffer
  const trees = new Map(); // sha -> Map(path -> blobSha)
  const commits = new Map(); // sha -> { tree, parents, message, author }
  let head;
  const sha = buf => crypto.createHash('sha1').update(buf).digest('hex');
  const putBlob = buf => { const s = sha(buf); blobs.set(s, buf); return s; };
  const putTree = map => { const s = sha(JSON.stringify([...map].sort())); trees.set(s, map); return s; };
  const putCommit = c => { const s = sha(JSON.stringify(c) + Math.random()); commits.set(s, c); return s; };

  // Anfangsstand
  const init = new Map();
  const walk = dir => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) walk(rel);
      else init.set(rel, putBlob(fs.readFileSync(path.join(root, rel))));
    }
  };
  for (const inc of include) fs.statSync(path.join(root, inc)).isDirectory() ? walk(inc) : init.set(inc, putBlob(fs.readFileSync(path.join(root, inc))));
  head = putCommit({ tree: putTree(init), parents: [], message: 'Anfangsstand', author: { name: 'Test', date: new Date().toISOString() } });

  const resolve = ref => (ref === 'main' || !ref ? head : [...commits.keys()].find(k => k.startsWith(ref)));
  const files = ref => trees.get(commits.get(resolve(ref)).tree);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const body = await new Promise(r => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => r(Buffer.concat(c))); });
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    try {
      if (url.pathname.startsWith('/site/')) {
        const p = decodeURIComponent(url.pathname.slice(6)) || 'index.html';
        const f = files('main');
        const key = f.has(p) ? p : f.has(p + 'index.html') ? p + 'index.html' : null;
        if (!key) return json(404, {});
        const ext = key.split('.').pop();
        const types = { html: 'text/html; charset=utf-8', js: 'text/javascript', json: 'application/json', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' };
        res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
        return res.end(blobs.get(f.get(key)));
      }
      if (req.headers.authorization !== 'Bearer test-token') return json(401, { message: 'Bad credentials' });
      const m = url.pathname.match(/^\/repos\/[^/]+\/[^/]+(\/.*)$/);
      if (!m) return json(404, {});
      const p = m[1];
      let r;
      if (req.method === 'GET' && p === '/git/ref/heads/main') return json(200, { object: { sha: head } });
      if (req.method === 'GET' && (r = p.match(/^\/git\/commits\/(\w+)$/))) return json(200, { sha: r[1], tree: { sha: commits.get(r[1]).tree } });
      if (req.method === 'GET' && (r = p.match(/^\/contents\/(.*)$/))) {
        const fp = decodeURIComponent(r[1]);
        const f = files(url.searchParams.get('ref'));
        if (f.has(fp)) {
          if ((req.headers.accept || '').includes('raw')) { res.writeHead(200); return res.end(blobs.get(f.get(fp))); }
          return json(200, { name: fp.split('/').pop(), path: fp, size: blobs.get(f.get(fp)).length, type: 'file' });
        }
        const list = [...f.keys()].filter(k => k.startsWith(fp + '/') && !k.slice(fp.length + 1).includes('/'));
        if (!list.length) return json(404, { message: 'Not Found' });
        return json(200, list.map(k => ({ name: k.split('/').pop(), path: k, size: blobs.get(f.get(k)).length, type: 'file' })));
      }
      if (req.method === 'POST' && p === '/git/blobs') {
        const b = JSON.parse(body);
        return json(201, { sha: putBlob(Buffer.from(b.content, b.encoding === 'base64' ? 'base64' : 'utf8')) });
      }
      if (req.method === 'POST' && p === '/git/trees') {
        const b = JSON.parse(body);
        const map = new Map(trees.get(b.base_tree));
        for (const e of b.tree) e.sha === null ? map.delete(e.path) : map.set(e.path, e.sha);
        return json(201, { sha: putTree(map) });
      }
      if (req.method === 'POST' && p === '/git/commits') {
        const b = JSON.parse(body);
        const s = putCommit({ tree: b.tree, parents: b.parents, message: b.message, author: b.author });
        return json(201, { sha: s, html_url: `https://github.example/commit/${s}` });
      }
      if (req.method === 'PATCH' && p === '/git/refs/heads/main') {
        const b = JSON.parse(body);
        if (commits.get(b.sha).parents[0] !== head) return json(422, { message: 'Update is not a fast forward' });
        head = b.sha;
        return json(200, { object: { sha: head } });
      }
      if (req.method === 'GET' && p === '/commits') {
        const out = [];
        for (let s = head; s && out.length < Number(url.searchParams.get('per_page') || 10); s = commits.get(s).parents[0])
          out.push({ sha: s, commit: { message: commits.get(s).message, author: commits.get(s).author } });
        return json(200, out);
      }
      if (req.method === 'GET' && (r = p.match(/^\/commits\/(\w+)$/))) {
        const s = resolve(r[1]);
        const c = commits.get(s);
        const now = trees.get(c.tree), before = c.parents[0] ? trees.get(commits.get(c.parents[0]).tree) : new Map();
        const changed = [];
        for (const [k, v] of now) if (!before.has(k)) changed.push({ filename: k, status: 'added' }); else if (before.get(k) !== v) changed.push({ filename: k, status: 'modified' });
        for (const k of before.keys()) if (!now.has(k)) changed.push({ filename: k, status: 'removed' });
        return json(200, { sha: s, commit: { message: c.message }, parents: c.parents.map(x => ({ sha: x })), files: changed });
      }
      if (p === '/pages/builds/latest') return json(404, {});
      json(404, { message: 'nicht nachgebaut: ' + req.method + ' ' + p });
    } catch (e) {
      json(500, { message: String(e) });
    }
  });
  server.listen(port);
  return {
    server,
    read: (p, ref = 'main') => { const b = files(ref).get(p); return b && blobs.get(b); },
    has: p => files('main').has(p),
    head: () => head,
    log: () => { const o = []; for (let s = head; s; s = commits.get(s).parents[0]) o.push(commits.get(s).message); return o; },
  };
}
