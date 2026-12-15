/* Minimaler Renderer für die exportierten Claude-Design-Entwürfe.
   Unterstützt {{platzhalter}}, <sc-for>, <sc-if> und onClick-Handler.
   Speisekarte und Öffnungszeiten kommen aus /data/*.json (gepflegt über den Claude-Connector). */
class DCLogic {
  constructor() { this.props = {}; this.state = null; }
  setState(patch) { this.state = Object.assign({}, this.state || {}, patch); dcRender(); }
  forceUpdate() { dcRender(); }
}
let dcInst, dcRoot, dcTpl;
const DC_DATA = (document.currentScript && document.currentScript.dataset.daten) || '../../data/';
const DC_WHOLE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;

/* ---------- Daten ---------- */
let MENU = [];
let HOURS = [];      // [wochentag 0=So, name, von (Stunden), bis (Stunden), geschlossen]
let HOURS_NOTE = '';
let SPECIAL = [];    // Sondertage: {datum, name, geschlossen, von, bis, hinweis}
let NOTICES = [];    // Meldungen oben auf der Seite: {titel, text, ab, bis} – Zeiten in Ortszeit Münster
const DC_DAYS = { Sonntag: 0, Montag: 1, Dienstag: 2, Mittwoch: 3, Donnerstag: 4, Freitag: 5, Samstag: 6 };
const DC_SHORT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

function dcHours(s) { const [h, m] = String(s || '0:00').split(':').map(Number); return h + (m || 0) / 60; }
async function dcLoadData() {
  const get = f => fetch(DC_DATA + f, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(f + ': ' + r.status); return r.json(); });
  const [karte, zeiten] = await Promise.all([get('speisekarte.json'), get('oeffnungszeiten.json')]);
  MENU = karte.kategorien.map(k => ({
    id: k.id, label: k.name,
    groups: k.gruppen.map(g => ({ t: g.titel, s: g.hinweis || '', items: g.artikel.map(a => [a.name, a.beschreibung || '', a.preis || '']) }))
  }));
  HOURS = zeiten.tage.map(t => [DC_DAYS[t.tag], t.tag, dcHours(t.von), dcHours(t.bis), !!t.geschlossen]);
  HOURS_NOTE = zeiten.hinweis || '';
  SPECIAL = (zeiten.sondertage || []).slice().sort((a, b) => (a.datum < b.datum ? -1 : 1));
  NOTICES = zeiten.meldungen || [];
}

function fmtH(x) { const h = Math.floor(x), m = Math.round((x - h) * 60); return h + ':' + (m < 10 ? '0' : '') + m; }
function dcTime(r) { return r[4] ? 'geschlossen' : fmtH(r[2]) + ' – ' + fmtH(r[3]) + ' Uhr'; }
/* Uhrzeit in Münster, unabhängig von der Zeitzone des Geräts. */
function dcNow() {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).forEach(x => { p[x.type] = x.value; });
  return { date: p.year + '-' + p.month + '-' + p.day, time: p.hour + ':' + p.minute };
}
function dcAddDays(date, n) { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function dcWeekday(date) { return new Date(date + 'T12:00:00Z').getUTCDay(); }
/* Zeiten eines Datums: Sondertag vor regulärem Wochentag. */
function dcHoursFor(date) {
  const wd = dcWeekday(date), r = HOURS.find(x => x[0] === wd) || [wd, '', 0, 0, true];
  const s = SPECIAL.find(x => x.datum === date);
  return s ? [wd, r[1], dcHours(s.von), dcHours(s.bis), !!s.geschlossen] : r;
}
function openInfo() {
  const now = dcNow(), d = dcWeekday(now.date), h = dcHours(now.time), r = dcHoursFor(now.date);
  const open = !r[4] && h >= r[2] && h < r[3];
  let status;
  if (open) status = 'Jetzt geöffnet · bis ' + fmtH(r[3]) + ' Uhr';
  else if (!r[4] && h < r[2]) status = 'Öffnet heute um ' + fmtH(r[2]) + ' Uhr';
  else {
    status = 'Heute geschlossen';
    for (let i = 1; i <= 14; i++) {
      const nx = dcHoursFor(dcAddDays(now.date, i));
      if (!nx[4]) { status = 'Geschlossen · ' + (i === 1 ? 'morgen' : nx[1]) + ' ab ' + fmtH(nx[2]) + ' Uhr'; break; }
    }
  }
  if (HOURS_NOTE) status += ' · ' + HOURS_NOTE;
  /* Sondertage verschwinden am Folgetag um 00:01 Uhr. */
  const ab = now.time === '00:00' ? dcAddDays(now.date, -1) : now.date, jetzt = now.date + 'T' + now.time;
  const sonder = SPECIAL.filter(s => s.datum >= ab).map(s => {
    const [y, m, t] = s.datum.split('-').map(Number);
    return { tag: DC_SHORT[dcWeekday(s.datum)] + ', ' + t + '.' + m + '.' + y, name: s.name, time: dcTime(dcHoursFor(s.datum)), note: s.hinweis || '', hasNote: !!s.hinweis };
  });
  return {
    open, status, sonder, hatSonder: sonder.length > 0,
    meldungen: NOTICES.filter(n => (!n.ab || jetzt >= n.ab) && (!n.bis || jetzt < n.bis)),
    today: r[4] ? 'Heute geschlossen' : 'Heute ' + fmtH(r[2]) + ' – ' + fmtH(r[3]) + ' Uhr',
    hours: HOURS.map(x => ({ day: x[1], time: dcTime(x[0] === d ? r : x), isToday: x[0] === d }))
  };
}
/* Kurzfassung für Fußzeilen: aufeinanderfolgende Tage mit gleichen Zeiten zusammenfassen. */
function dcHoursShort() {
  const out = [];
  HOURS.forEach(r => {
    const key = r[4] ? 'zu' : r[2] + '-' + r[3], last = out[out.length - 1];
    if (last && last.key === key) last.bis = r[0]; else out.push({ key, von: r[0], bis: r[0], r });
  });
  return out.map(g => {
    const tage = DC_SHORT[g.von] + (g.bis !== g.von ? ' – ' + DC_SHORT[g.bis] : '');
    const zeit = g.r[4] ? 'geschlossen' : fmtH(g.r[2]) + ' – ' + fmtH(g.r[3]);
    return { lang: tage + ' ' + zeit, kurz: (tage + ' ' + zeit).replace(/ – /g, '–') };
  });
}
function menuTabs(self, on, off) {
  const cur = (self.state && self.state.tab) || (MENU[0] && MENU[0].id);
  const sel = MENU.find(t => t.id === cur) || MENU[0] || { groups: [] };
  return {
    tabs: MENU.map(t => ({ label: t.label, active: t.id === sel.id, style: t.id === sel.id ? on : off, pick: () => self.setState({ tab: t.id }) })),
    groups: sel.groups.map(g => ({ t: g.t, s: g.s || '', hasS: !!g.s, items: g.items.map(i => ({ n: i[0], d: i[1], p: i[2], hasD: !!i[1] })) }))
  };
}

/* ---------- Renderer ---------- */
function dcGet(scope, path) {
  path = path.trim();
  if (path === 'true') return true;
  if (path === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), scope);
}
function dcInterp(s, scope) {
  return s.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (m, p) => { const v = dcGet(scope, p); return v == null ? '' : String(v); });
}
function dcProc(node, scope, out) {
  if (node.nodeType === 3) { out.appendChild(document.createTextNode(dcInterp(node.nodeValue, scope))); return; }
  if (node.nodeType !== 1) return;
  const tag = node.localName;
  if (tag === 'sc-for') {
    const list = dcGet(scope, node.getAttribute('list').match(DC_WHOLE)[1]) || [];
    const as = node.getAttribute('as') || 'item';
    list.forEach((it, i) => {
      const s = Object.create(scope); s[as] = it; s.$index = i;
      node.childNodes.forEach(c => dcProc(c, s, out));
    });
    return;
  }
  if (tag === 'sc-if') {
    if (dcGet(scope, node.getAttribute('value').match(DC_WHOLE)[1])) node.childNodes.forEach(c => dcProc(c, scope, out));
    return;
  }
  const el = document.createElementNS(node.namespaceURI, tag);
  for (const a of Array.from(node.attributes)) {
    if (a.name.startsWith('hint-')) continue;
    const whole = a.value.match(DC_WHOLE);
    if (a.name.startsWith('on') && whole) {
      const fn = dcGet(scope, whole[1]);
      if (typeof fn === 'function') el.addEventListener(a.name.slice(2).toLowerCase(), fn);
      continue;
    }
    el.setAttribute(a.name, dcInterp(a.value, scope));
  }
  node.childNodes.forEach(c => dcProc(c, scope, el));
  out.appendChild(el);
}
function dcRender() {
  const open = Array.from(dcRoot.querySelectorAll('details')).map(d => d.open);
  const frag = document.createDocumentFragment();
  const vals = Object.assign({ zeitenKurz: dcHoursShort() }, dcInst.renderVals());
  dcTpl.content.childNodes.forEach(c => dcProc(c, vals, frag));
  dcRoot.replaceChildren(frag);
  dcRoot.querySelectorAll('details').forEach((d, i) => { if (open[i]) d.open = true; });
}
async function mount(C) {
  dcTpl = document.getElementById('dc-tpl');
  dcRoot = document.getElementById('dc-root');
  try { await dcLoadData(); }
  catch (e) { console.error('Speisekarte/Öffnungszeiten konnten nicht geladen werden', e); }
  dcInst = new C();
  dcRender();
  /* Offene Seiten aktuell halten: Meldungen, Sondertage und Status ohne Neuladen umschalten. */
  let stand = JSON.stringify(openInfo());
  setInterval(() => { const neu = JSON.stringify(openInfo()); if (neu !== stand) { stand = neu; dcRender(); } }, 20000);
  if (location.hash.length > 1) {
    const t = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (t) t.scrollIntoView();
  }
}
