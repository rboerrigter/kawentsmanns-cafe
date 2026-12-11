import { OAuthProvider, AuthorizationError, CimdFetchError } from '@cloudflare/workers-oauth-provider';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Env, Props } from './env';
import { buildServer } from './mcp';
import { Repo, RepoError } from './github';
import { EingabeFehler } from './menu';
import { ersetzeDatei, zielInfo } from './dateien';

const esc = (v: string) => v.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/* ---------- MCP-Endpunkt (nur mit gültigem Token erreichbar) ---------- */

const mcpHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext & { props: Props }) {
    const props = ctx.props;
    if (!props?.name) return new Response('Nicht angemeldet', { status: 401 });
    const server = buildServer(env, props, new URL(request.url).origin);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(request);
  },
};

/* ---------- Seiten ---------- */

function seite(titel: string, inhalt: string, status = 200, headers?: Headers) {
  const h = headers || new Headers();
  h.set('Content-Type', 'text/html; charset=utf-8');
  h.set('X-Frame-Options', 'DENY');
  h.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; form-action 'self' https:; frame-ancestors 'none'");
  h.set('Referrer-Policy', 'no-referrer');
  h.set('Cache-Control', 'no-store');
  return new Response(
    `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(titel)} · Kawentsmanns Café</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#EDF2F5;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#44668c}
main{background:#fff;max-width:440px;width:calc(100% - 32px);border-radius:20px;padding:32px;box-shadow:0 10px 40px rgba(68,102,140,.15)}
h1{margin:0 0 4px;color:#843355;font-size:26px;line-height:1.2}
.sub{margin:0 0 24px;color:#7a8ea6;font-size:14px}
label{display:block;font-weight:600;margin:16px 0 6px}
input[type=text],input[type=password],input[type=file]{width:100%;box-sizing:border-box;padding:12px 14px;border:1px solid #c9d6e2;border-radius:12px;font:inherit;color:#1f2d3d}
button{margin-top:24px;width:100%;padding:14px;border:0;border-radius:999px;background:#843355;color:#fff;font:inherit;font-weight:700;cursor:pointer}
button.zweit{background:transparent;color:#843355;margin-top:8px}
.info{background:#FDF3D9;border-radius:12px;padding:12px 14px;font-size:14px;margin-top:16px}
.fehler{background:#fbe3ea;color:#843355;border-radius:12px;padding:12px 14px;font-size:14px}
.ok{background:#e3f4ea;color:#1e6b3e;border-radius:12px;padding:12px 14px}
img{max-width:100%;border-radius:12px;margin-top:8px}
a{color:#843355}
</style></head><body><main>${inhalt}</main></body></html>`,
    { status, headers: h },
  );
}

/* ---------- Anmeldung ---------- */

async function sha256(s: string) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}
async function hex(s: string) {
  return [...(await sha256(s))].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function passwortOk(env: Env, eingabe: string) {
  const a = await sha256(eingabe);
  let ok = false;
  for (const pw of (env.TEAM_PASSWORT || '').split('\n').map(s => s.trim()).filter(Boolean)) {
    const b = await sha256(pw);
    if ((crypto.subtle as any).timingSafeEqual(a, b)) ok = true;
  }
  return ok;
}

function loginForm(details: { clientName: string; redirectHost: string; redirectIsLoopback: boolean }, handle: string, fehler = '', name = '') {
  return `<h1>Website-Redaktion</h1><p class="sub">Kawentsmanns Café &amp; Tagesbar</p>
${fehler ? `<p class="fehler">${esc(fehler)}</p>` : ''}
<form method="post" autocomplete="on">
<input type="hidden" name="handle" value="${esc(handle)}">
<label for="name">Dein Name</label>
<input id="name" name="name" type="text" required maxlength="60" value="${esc(name)}" autocomplete="name">
<label for="pw">Teampasswort</label>
<input id="pw" name="passwort" type="password" required autocomplete="current-password">
<p class="info"><strong>${esc(details.clientName)}</strong> bekommt damit Zugriff auf Speisekarte, Öffnungszeiten, Texte und Bilder der Website. Der Zugang wird an <strong>${esc(details.redirectHost)}</strong> übergeben.${
    details.redirectIsLoopback ? '<br><strong>Achtung:</strong> Das ist ein Programm auf diesem Computer. Nur fortfahren, wenn du die Anmeldung gerade selbst gestartet hast.' : ''
  }<br>Dein Name erscheint bei jeder Änderung im Verlauf.</p>
<button name="entscheidung" value="ja">Anmelden &amp; verbinden</button>
<button class="zweit" name="entscheidung" value="nein" formnovalidate>Abbrechen</button>
</form>`;
}

async function authorize(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  try {
    if (request.method === 'GET') {
      const authReq = await oauth.parseAuthRequest(request);
      const details = await oauth.describeConsent(authReq);
      const consent = await oauth.beginConsent(authReq);
      const anzeige = { clientName: details.clientName, redirectHost: details.redirectHost, redirectIsLoopback: details.redirectIsLoopback };
      await env.OAUTH_KV.put(`login-anzeige:${await hex(consent.handle)}`, JSON.stringify(anzeige), { expirationTtl: 600 });
      return seite('Anmelden', loginForm(details, consent.handle), 200, consent.headers);
    }
    if (request.method !== 'POST') return new Response('Methode nicht erlaubt', { status: 405 });

    const form = await request.formData();
    const handle = String(form.get('handle') || '');
    if (form.get('entscheidung') !== 'ja') {
      const denied = await oauth.denyConsent(request, handle);
      denied.headers.set('Location', denied.redirectTo);
      return new Response(null, { status: 302, headers: denied.headers });
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unbekannt';
    const sperrKey = `login-fehler:${ip}`;
    const fehlversuche = Number((await env.OAUTH_KV.get(sperrKey)) || 0);
    const name = String(form.get('name') || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const ok = fehlversuche < 10 && name.length > 1 && (await passwortOk(env, String(form.get('passwort') || '')));
    if (!ok) {
      if (fehlversuche < 10) await env.OAUTH_KV.put(sperrKey, String(fehlversuche + 1), { expirationTtl: 900 });
      const msg = fehlversuche >= 10 ? 'Zu viele Fehlversuche. Bitte in 15 Minuten noch einmal versuchen.' : name.length <= 1 ? 'Bitte deinen Namen angeben.' : 'Das Passwort stimmt nicht.';
      const anzeige = await env.OAUTH_KV.get(`login-anzeige:${await hex(handle)}`);
      if (!anzeige || fehlversuche >= 10)
        return seite('Anmelden', `<h1>Website-Redaktion</h1><p class="fehler">${esc(msg)}</p><p>Bitte schließe dieses Fenster und starte die Verbindung in Claude noch einmal.</p>`, 401);
      // Der Handle ist noch nicht verbraucht: Formular mit Fehlermeldung erneut zeigen.
      return seite('Anmelden', loginForm(JSON.parse(anzeige), handle, msg, name), 401);
    }

    const approved = await oauth.approveConsent(request, handle, { scope: ['redaktion'] });
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: name.toLowerCase(),
      metadata: { name },
      scope: ['redaktion'],
      props: { name } satisfies Props,
    });
    approved.headers.set('Location', redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (error) {
    if (error instanceof AuthorizationError && (error as any).redirectTo) return Response.redirect((error as any).redirectTo, 302);
    if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
      const msg = error instanceof AuthorizationError ? (error as any).description || error.message : 'Diese App konnte nicht überprüft werden.';
      return seite('Fehler', `<h1>Anmeldung nicht möglich</h1><p class="fehler">${esc(String(msg))}</p><p>Bitte die Verbindung in Claude neu starten.</p>`, 400);
    }
    throw error;
  }
}

/* ---------- Upload-Seite ---------- */

async function hochladen(request: Request, env: Env, token: string): Promise<Response> {
  if (!/^[0-9a-f]{64}$/.test(token)) return seite('Link ungültig', '<h1>Link ungültig</h1>', 404);
  const key = `upload:${token}`;
  const raw = await env.OAUTH_KV.get(key);
  if (!raw)
    return seite('Link abgelaufen', '<h1>Link abgelaufen</h1><p>Dieser Upload-Link ist abgelaufen oder wurde schon benutzt. Bitte in Claude einen neuen anfordern.</p>', 410);
  const { ziel, wer } = JSON.parse(raw) as { ziel: string; wer: string };
  const repo = new Repo(env);
  let info;
  try {
    info = await zielInfo(env, repo, ziel);
  } catch (e) {
    return seite('Fehler', `<h1>Ziel nicht gefunden</h1><p class="fehler">${esc((e as Error).message)}</p>`, 404);
  }
  const accept = info.art === 'pdf' ? 'application/pdf' : 'image/jpeg,image/png,image/webp';
  const formular = (fehler = '') => `<h1>Datei hochladen</h1><p class="sub">Ersetzt: ${esc(info.titel)}</p>
${fehler ? `<p class="fehler">${esc(fehler)}</p>` : ''}
${info.art === 'bild' && info.vorschau ? `<p>Aktuelles Bild:</p><img src="${esc(info.vorschau)}" alt="">` : ''}
${info.art === 'pdf' && info.vorschau ? `<p><a href="${esc(info.vorschau)}" target="_blank" rel="noopener">Aktuelle PDF ansehen</a></p>` : ''}
<form method="post" enctype="multipart/form-data">
<label for="datei">${info.art === 'pdf' ? 'Neue Speisekarte (PDF, max. 25 MB)' : 'Neues Bild (JPG, PNG oder WebP, max. 8 MB)'}</label>
<input id="datei" name="datei" type="file" accept="${accept}" required>
${info.art === 'bild' ? '<p class="info">Am besten querformatig, ca. 1800 px breit und unter 1 MB. Das Bild wird so übernommen, wie es ist.</p>' : ''}
<button>Hochladen &amp; ersetzen</button>
</form>`;

  if (request.method === 'GET') return seite('Hochladen', formular());
  if (request.method !== 'POST') return new Response('Methode nicht erlaubt', { status: 405 });

  const form = await request.formData();
  const datei = form.get('datei');
  if (!datei || typeof datei === 'string') return seite('Hochladen', formular('Bitte eine Datei auswählen.'), 400);
  const bytes = new Uint8Array(await (datei as File).arrayBuffer());
  try {
    const antwort = await ersetzeDatei(env, repo, ziel, bytes, wer);
    await env.OAUTH_KV.delete(key);
    return seite('Erledigt', `<h1>Erledigt</h1><p class="ok">${esc(antwort).replace(/\n/g, '<br>')}</p><p>Du kannst dieses Fenster schließen und in Claude weitermachen.</p>`);
  } catch (e) {
    if (e instanceof EingabeFehler) return seite('Hochladen', formular(e.message), 400);
    if (e instanceof RepoError) return seite('Hochladen', formular(`Speichern fehlgeschlagen: ${e.message}`), 502);
    throw e;
  }
}

/* ---------- Alles andere ---------- */

const defaultHandler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/authorize') return authorize(request, env);
    const up = url.pathname.match(/^\/hochladen\/([^/]+)$/);
    if (up) return hochladen(request, env, up[1]);
    if (url.pathname === '/')
      return seite(
        'Redaktion',
        `<h1>Website-Redaktion</h1><p class="sub">Kawentsmanns Café &amp; Tagesbar</p><p>Das ist der Connector für Claude. In Claude unter <em>Einstellungen → Connectors → Eigenen Connector hinzufügen</em> diese Adresse eintragen:</p><p class="info"><strong>${esc(url.origin)}/mcp</strong></p>`,
      );
    return new Response('Nicht gefunden', { status: 404 });
  },
};

let provider: OAuthProvider<Env> | undefined;

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    provider ??= new OAuthProvider<Env>({
      apiRoute: '/mcp',
      apiHandler: mcpHandler as any,
      defaultHandler: defaultHandler as any,
      authorizeEndpoint: '/authorize',
      tokenEndpoint: '/token',
      clientRegistrationEndpoint: '/register',
      scopesSupported: ['redaktion'],
      clientIdMetadataDocumentEnabled: true,
      accessTokenTTL: 3600,
      refreshTokenTTL: 90 * 24 * 3600,
      resourceMetadata: {
        resource: env.PUBLIC_URL.replace(/\/$/, '') + '/mcp',
        authorization_servers: [env.PUBLIC_URL.replace(/\/$/, '')],
        resource_name: 'Kawentsmanns Café – Website-Redaktion',
      },
    });
    return provider.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;

