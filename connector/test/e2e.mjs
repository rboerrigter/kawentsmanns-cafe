// Ende-zu-Ende-Test: falsches GitHub (mock-github.mjs) + Connector in `wrangler dev`,
// Anmeldung wie Claude (Registrierung, PKCE, Login-Formular, Token) und Aufruf aller Werkzeuge.
// Start: npm test   (im Ordner connector/)
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startMock } from './mock-github.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const website = path.resolve(here, '../..');
const W = 'http://localhost:8787';
const MOCK_PORT = 8790;
const PASSWORT = 'test-passwort-' + crypto.randomBytes(4).toString('hex');
let fehler = 0;
const ok = (cond, was, extra = '') => { console.log(`${cond ? '✔' : '✘'} ${was}${!cond && extra ? `\n    ${String(extra).slice(0, 600)}` : ''}`); if (!cond) fehler++; };

// 1) Falsches GitHub
const mock = startMock({ root: website, port: MOCK_PORT, include: ['index.html', 'entwuerfe', 'data', 'speisekarte'] });

// 2) Connector mit Test-Konfiguration
const prod = fs.readFileSync(path.join(here, '../wrangler.jsonc'), 'utf8');
const vars = JSON.parse(prod.replace(/^\s*\/\/.*$/gm, '')).vars;
fs.writeFileSync(path.join(here, 'wrangler.test.jsonc'), JSON.stringify({
  name: 'kawentsmann-redaktion-test', main: '../src/index.ts', compatibility_date: '2026-12-01', compatibility_flags: ['nodejs_compat'],
  kv_namespaces: [{ binding: 'OAUTH_KV', id: 'test' }],
  vars: { ...vars, PUBLIC_URL: W, GITHUB_API: `http://localhost:${MOCK_PORT}`, SITE_URL: `http://localhost:${MOCK_PORT}/site/` },
}, null, 2));
fs.writeFileSync(path.join(here, '.dev.vars'), `GITHUB_TOKEN=test-token\nTEAM_PASSWORT=${PASSWORT}\n`);
const wr = spawn('npx', ['wrangler', 'dev', '-c', 'test/wrangler.test.jsonc', '--port', '8787', '--ip', '127.0.0.1', '--persist-to', 'test/.state'], {
  cwd: path.join(here, '..'), shell: true, stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
wr.stdout.on('data', d => (log += d)); wr.stderr.on('data', d => (log += d));
const ende = code => { try { process.platform === 'win32' ? spawn('taskkill', ['/pid', String(wr.pid), '/T', '/F']) : wr.kill(); } catch {} mock.server.close(); setTimeout(() => process.exit(code), 500); };
for (let i = 0; !/Ready on/.test(log); i++) { if (i > 120) { console.log(log); ende(1); } await new Promise(r => setTimeout(r, 500)); }

try {
  // 3) Ohne Token kein Zugriff
  const anon = await fetch(`${W}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: '{}' });
  ok(anon.status === 401 && /resource_metadata/.test(anon.headers.get('www-authenticate') || ''), 'MCP ohne Anmeldung: 401 mit Hinweis auf die Anmeldung', anon.status);

  // 4) Anmeldung wie ein MCP-Client
  const meta = await (await fetch(`${W}/.well-known/oauth-authorization-server`)).json();
  ok(!!meta.registration_endpoint, 'Server-Metadaten mit Registrierung');
  const reg = await (await fetch(meta.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Test-Claude', redirect_uris: ['https://claude.example/cb'], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) })).json();
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const authUrl = `${meta.authorization_endpoint}?` + new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'https://claude.example/cb', code_challenge: challenge, code_challenge_method: 'S256', state: 'abc', resource: `${W}/mcp`, scope: 'redaktion' });
  const page = await fetch(authUrl);
  const html = await page.text();
  const cookie = page.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  const handle = html.match(/name="handle" value="([^"]+)"/)?.[1];
  ok(page.status === 200 && handle && html.includes('Test-Claude') && html.includes('claude.example'), 'Login-Seite zeigt App-Namen und Ziel');
  const post = body => fetch(meta.authorization_endpoint, { method: 'POST', redirect: 'manual', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  const falsch = await post({ handle, name: 'Testerin', passwort: 'falsch', entscheidung: 'ja' });
  const falschHtml = await falsch.text();
  ok(falsch.status === 401 && falschHtml.includes('Passwort stimmt nicht') && falschHtml.includes('name="handle"'), 'Falsches Passwort: Fehlermeldung, Formular bleibt');
  const richtig = await post({ handle, name: 'Testerin', passwort: PASSWORT, entscheidung: 'ja' });
  const loc = new URL(richtig.headers.get('location') || 'http://x/');
  ok(richtig.status === 302 && loc.searchParams.get('code') && loc.searchParams.get('state') === 'abc', 'Richtiges Passwort: Weiterleitung mit Code', richtig.status + ' ' + (await richtig.text()).slice(0, 300));
  const tok = await (await fetch(meta.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), redirect_uri: 'https://claude.example/cb', client_id: reg.client_id, code_verifier: verifier, resource: `${W}/mcp` }) })).json();
  ok(!!tok.access_token && !!tok.refresh_token, 'Token erhalten (mit Refresh-Token)', JSON.stringify(tok));

  // 5) MCP-Werkzeuge
  const client = new Client({ name: 'e2e', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${W}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${tok.access_token}` } } }));
  const tools = (await client.listTools()).tools.map(t => t.name);
  ok(tools.length === 17, `17 Werkzeuge: ${tools.join(', ')}`);
  const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); return { text: r.content.map(c => c.text).join('\n'), err: !!r.isError }; };
  const karte = () => JSON.parse(mock.read('data/speisekarte.json').toString());
  const artikel = name => karte().kategorien.flatMap(k => k.gruppen.flatMap(g => g.artikel)).find(a => a.name === name);

  let r = await call('speisekarte_anzeigen', { suche: 'chai' });
  ok(r.text.includes('Iced Chai Latte') && r.text.includes('iced-chai-latte'), 'Suche „chai“ findet Iced Chai Latte', r.text);
  r = await call('speisekarte_anzeigen', { kategorie: 'Kaffee & Tee' });
  ok(r.text.includes('# Kaffee & Tee') && r.text.includes('Flat White'), 'Kategorie per Name anzeigen');

  r = await call('artikel_aendern', { artikel: 'Iced Chai Latte', preis: '5.5' });
  ok(!r.err && artikel('Iced Chai Latte')?.preis === '5,50', 'Preis ändern („5.5“ → „5,50“)', r.text);
  r = await call('artikel_aendern', { artikel: 'iced-chai-latte', name: 'Iced Dirty Chai', beschreibung: 'Chai mit einem Shot Espresso' });
  ok(!r.err && artikel('Iced Dirty Chai')?.beschreibung === 'Chai mit einem Shot Espresso', 'Name und Beschreibung ändern', r.text);
  r = await call('artikel_aendern', { artikel: 'Iced Dirty Chai', preis: '5,50' });
  ok(r.err && r.text.includes('nichts geändert'), 'Unveränderter Preis wird gemeldet', r.text);
  r = await call('artikel_aendern', { artikel: 'Latte', preis: '1' });
  ok(r.err && r.text.includes('mehrere Artikel'), 'Mehrdeutiger Name: Rückfrage mit Kandidaten', r.text);
  r = await call('artikel_aendern', { artikel: 'Espresso', preis: 'teuer' });
  ok(r.err && r.text.includes('nicht verstanden'), 'Unsinniger Preis wird abgelehnt', r.text);
  r = await call('artikel_hinzufuegen', { gruppe: 'Iced Kaffee & Co.', name: 'Iced Pumpkin Latte', preis: '5,90', nach_artikel: 'Iced Latte' });
  const iced = karte().kategorien.find(k => k.id === 'kaffee').gruppen.find(g => g.titel === 'Iced Kaffee & Co.').artikel.map(a => a.name);
  ok(!r.err && iced[iced.indexOf('Iced Latte') + 1] === 'Iced Pumpkin Latte', 'Artikel hinter „Iced Latte“ hinzufügen', r.text);
  r = await call('artikel_entfernen', { artikel: 'Iced Solero' });
  ok(!r.err && !artikel('Iced Solero'), 'Artikel entfernen', r.text);
  r = await call('artikel_verschieben', { artikel: 'Iced Pumpkin Latte', nach_artikel: 'anfang' });
  ok(!r.err && karte().kategorien.find(k => k.id === 'kaffee').gruppen[1].artikel[0].name === 'Iced Pumpkin Latte', 'Artikel an den Anfang verschieben', r.text);
  r = await call('gruppe_hinzufuegen', { kategorie: 'kaffee', titel: 'Wintergetränke', hinweis: 'Nur im Dezember' });
  ok(!r.err && r.text.includes('gruppe-wintergetraenke'), 'Gruppe anlegen', r.text);
  r = await call('gruppe_bearbeiten', { gruppe: 'Wintergetränke', hinweis: 'Dezember bis Februar' });
  ok(!r.err, 'Gruppe bearbeiten', r.text);
  r = await call('gruppe_entfernen', { gruppe: 'gruppe-wintergetraenke' });
  ok(!r.err && !karte().kategorien.find(k => k.id === 'kaffee').gruppen.some(g => g.titel === 'Wintergetränke'), 'Leere Gruppe entfernen', r.text);
  r = await call('gruppe_entfernen', { gruppe: 'Tee' });
  ok(r.err && r.text.includes('enthält noch'), 'Volle Gruppe nur mit mit_artikeln', r.text);

  r = await call('oeffnungszeiten_aendern', { tage: [{ tag: 'Freitag', bis: '23 Uhr' }, { tag: 'Mo', geschlossen: true }], hinweis: 'Am 24.12. geschlossen' });
  const z = JSON.parse(mock.read('data/oeffnungszeiten.json').toString());
  ok(!r.err && z.tage[4].bis === '23:00' && z.tage[0].geschlossen && z.hinweis === 'Am 24.12. geschlossen', 'Öffnungszeiten ändern (Fr bis 23, Mo zu, Hinweis)', r.text);
  ok(r.text.includes('Täglich ab 9:30'), 'Fließtexte mit Uhrzeiten werden gemeldet', r.text);
  r = await call('oeffnungszeiten_aendern', { tage: [{ tag: 'Samstag', von: '22:00', bis: '10:00' }] });
  ok(r.err && r.text.includes('muss vor'), 'Unmögliche Zeiten werden abgelehnt', r.text);

  r = await call('texte_anzeigen', { seite: 'entwurf-a' });
  ok(r.text.includes('Speisekarte als PDF') && !r.text.includes('{{'), 'Texte einer Seite anzeigen (ohne Platzhalter)', r.text.slice(0, 300));
  r = await call('text_ersetzen', { seite: 'entwurf-a', alter_text: 'Speisekarte als PDF', neuer_text: 'Speisekarte (PDF) & Allergene' });
  const a = mock.read('entwuerfe/entwurf-a/index.html').toString();
  ok(!r.err && a.includes('Speisekarte (PDF) &amp; Allergene'), 'Text ersetzen (mit &-Zeichen sauber kodiert)', r.text);
  r = await call('text_ersetzen', { seite: 'entwurf-a', alter_text: 'font-family', neuer_text: 'kaputt' });
  ok(r.err, 'Kein Ersetzen in Styles/Attributen', r.text);
  r = await call('text_ersetzen', { seite: 'entwurf-a', alter_text: 'Kawentsmann', neuer_text: 'X' });
  ok(r.err && r.text.includes('-mal'), 'Mehrfach vorkommender Text braucht alle=true', r.text);
  r = await call('text_ersetzen', { seite: 'alle', alter_text: 'Täglich ab 9:30', neuer_text: 'Di – So ab 9:30' });
  ok(!r.err && r.text.includes('entwurf-a') && r.text.includes('entwurf-b'), 'Text auf allen Seiten ersetzen', r.text);
  r = await call('text_ersetzen', { seite: 'entwurf-a', alter_text: 'Speisekarte (PDF) & Allergene', neuer_text: '<script>' });
  ok(r.err, 'HTML im neuen Text wird abgelehnt', r.text);

  r = await call('bilder_auflisten');
  ok(r.text.includes('cafe-gastraum.jpg') && r.text.includes('entwurf-a'), 'Bilder mit Verwendung auflisten', r.text.slice(0, 300));
  r = await call('upload_link_erstellen', { ziel: 'gibtsnicht.jpg' });
  ok(r.err, 'Upload-Link für unbekanntes Bild wird abgelehnt', r.text);
  r = await call('upload_link_erstellen', { ziel: 'cafe-gastraum.jpg' });
  const link = r.text.match(/https?:\/\/\S+\/hochladen\/\w+/)?.[0];
  ok(!!link, 'Upload-Link erstellt', r.text);
  const form = await fetch(link);
  ok(form.status === 200 && (await form.text()).includes('type="file"'), 'Upload-Seite zeigt Dateiauswahl');
  const send = async (file, name, type) => { const fd = new FormData(); fd.append('datei', new Blob([file], { type }), name); return fetch(link, { method: 'POST', body: fd }); };
  let up = await send(Buffer.from('kein bild'), 'x.jpg', 'image/jpeg');
  ok(up.status === 400 && (await up.text()).includes('kein JPG'), 'Upload: falscher Dateityp wird abgelehnt');
  up = await send(fs.readFileSync(path.join(website, 'entwuerfe/img/logo-weiss.png')), 'neu.png', 'image/png');
  const upText = await up.text();
  ok(up.status === 200 && upText.includes('Erledigt'), 'Upload: PNG ersetzt cafe-gastraum.jpg', upText.slice(0, 400));
  ok(mock.has('entwuerfe/img/cafe-gastraum.png') && !mock.has('entwuerfe/img/cafe-gastraum.jpg') && mock.read('entwuerfe/entwurf-a/index.html').toString().includes('img/cafe-gastraum.png') && !mock.read('entwuerfe/entwurf-a/index.html').toString().includes('img/cafe-gastraum.jpg'), 'Formatwechsel: neue Datei, Verweise angepasst, alte gelöscht');
  up = await fetch(link);
  ok(up.status === 410, 'Upload-Link ist nur einmal nutzbar');

  r = await call('upload_link_erstellen', { ziel: 'speisekarte-pdf' });
  const pdfLink = r.text.match(/https?:\/\/\S+\/hochladen\/\w+/)?.[0];
  const pdf = fs.readFileSync(path.join(website, 'assets/Ettiket_Roseindd_print.pdf'));
  const fd = new FormData(); fd.append('datei', new Blob([pdf], { type: 'application/pdf' }), 'karte.pdf');
  up = await fetch(pdfLink, { method: 'POST', body: fd });
  ok(up.status === 200 && Buffer.compare(mock.read('speisekarte/Speisekarte.pdf'), pdf) === 0, 'PDF-Speisekarte ausgetauscht');

  r = await call('aenderungen_anzeigen', { anzahl: 5 });
  ok(r.text.includes('Testerin') && r.text.includes('Speisekarten-PDF ausgetauscht'), 'Verlauf zeigt Name und Änderung', r.text);
  const letzte = r.text.match(/- (\w{7}) /)[1];
  r = await call('aenderung_rueckgaengig', { aenderung: letzte });
  ok(!r.err && Buffer.compare(mock.read('speisekarte/Speisekarte.pdf'), fs.readFileSync(path.join(website, 'speisekarte/Speisekarte.pdf'))) === 0, 'Letzte Änderung rückgängig (alte PDF wieder da)', r.text);

  // Ergebnis für die Sichtprüfung im Browser behalten
  console.log(`\nCommits:\n- ${mock.log().join('\n- ')}`);
  console.log(`\nSeite mit Teststand: http://localhost:${MOCK_PORT}/site/entwuerfe/entwurf-a/`);
  await client.close();
} catch (e) {
  console.log('✘ Abbruch:', e); fehler++;
  console.log(log.slice(-3000));
}
console.log(fehler ? `\n${fehler} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
if (process.env.OFFEN_LASSEN) { console.log('Server laufen weiter (OFFEN_LASSEN).'); } else ende(fehler ? 1 : 0);
