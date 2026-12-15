/* Speisekarte und Öffnungszeiten: Datenformat, Suche, Prüfungen. */

export interface Artikel {
  id: string;
  name: string;
  beschreibung: string;
  preis: string;
}
export interface Gruppe {
  id: string;
  titel: string;
  hinweis: string;
  artikel: Artikel[];
}
export interface Kategorie {
  id: string;
  name: string;
  gruppen: Gruppe[];
}
export interface Speisekarte {
  hinweis?: string;
  kategorien: Kategorie[];
}
export interface Tag {
  tag: string;
  geschlossen: boolean;
  von: string;
  bis: string;
}
export interface Oeffnungszeiten {
  tage: Tag[];
  hinweis: string;
  /* Nur Anzeige: werden beim Ändern der Wochentage unverändert mitgespeichert. */
  meldungen?: { titel: string; text: string; ab?: string; bis?: string }[];
  sondertage?: { datum: string; name: string; geschlossen: boolean; von: string; bis: string; hinweis?: string }[];
}

export class EingabeFehler extends Error {}

export const TAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

export function toJson(data: unknown) {
  return JSON.stringify(data, null, 2) + '\n';
}

/* ---------- Kennungen ---------- */

export function slug(s: string) {
  return (
    s
      .toLowerCase()
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss')
      .replace(/^\+\s*/, 'extra ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'eintrag'
  );
}

function allIds(karte: Speisekarte) {
  const ids = new Set<string>();
  for (const k of karte.kategorien) {
    ids.add(k.id);
    for (const g of k.gruppen) {
      ids.add(g.id);
      for (const a of g.artikel) ids.add(a.id);
    }
  }
  return ids;
}

export function newId(karte: Speisekarte, base: string) {
  const ids = allIds(karte);
  let id = base,
    i = 2;
  while (ids.has(id)) id = `${base}-${i++}`;
  return id;
}

/* ---------- Suchen ---------- */

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[„“”"’']/g, '')
    .replace(/\s+/g, ' ')
    .trim();

interface Fundstelle {
  kategorie: Kategorie;
  gruppe: Gruppe;
  artikel: Artikel;
  index: number;
}

export function alleArtikel(karte: Speisekarte): Fundstelle[] {
  const out: Fundstelle[] = [];
  for (const kategorie of karte.kategorien)
    for (const gruppe of kategorie.gruppen) gruppe.artikel.forEach((artikel, index) => out.push({ kategorie, gruppe, artikel, index }));
  return out;
}

/** Artikel über Kennung oder Namen finden. Mehrdeutige Namen ergeben einen Fehler mit den Kandidaten. */
export function findeArtikel(karte: Speisekarte, suche: string): Fundstelle {
  const alle = alleArtikel(karte);
  const q = norm(suche);
  const byId = alle.find(f => f.artikel.id === suche.trim());
  if (byId) return byId;
  const exakt = alle.filter(f => norm(f.artikel.name) === q);
  if (exakt.length === 1) return exakt[0];
  const treffer = exakt.length > 1 ? exakt : alle.filter(f => norm(f.artikel.name).includes(q));
  if (treffer.length === 1) return treffer[0];
  if (treffer.length === 0) throw new EingabeFehler(`Kein Artikel „${suche}“ gefunden. Mit speisekarte_anzeigen (suche) nach dem richtigen Namen suchen.`);
  throw new EingabeFehler(
    `„${suche}“ passt auf mehrere Artikel. Bitte die Kennung (id) angeben:\n` +
      treffer.map(f => `- ${f.artikel.id}: ${f.artikel.name} (${f.kategorie.name} › ${f.gruppe.titel}) ${f.artikel.preis}`).join('\n'),
  );
}

export function findeGruppe(karte: Speisekarte, suche: string): { kategorie: Kategorie; gruppe: Gruppe; index: number } {
  const q = norm(suche);
  const alle = karte.kategorien.flatMap(kategorie => kategorie.gruppen.map((gruppe, index) => ({ kategorie, gruppe, index })));
  const byId = alle.find(f => f.gruppe.id === suche.trim());
  if (byId) return byId;
  const treffer = alle.filter(f => norm(f.gruppe.titel) === q);
  const t = treffer.length ? treffer : alle.filter(f => norm(f.gruppe.titel).includes(q));
  if (t.length === 1) return t[0];
  if (t.length === 0) throw new EingabeFehler(`Keine Gruppe „${suche}“ gefunden. Gruppen: ${alle.map(f => `${f.gruppe.id} (${f.gruppe.titel})`).join(', ')}`);
  throw new EingabeFehler(`„${suche}“ passt auf mehrere Gruppen: ${t.map(f => `${f.gruppe.id} (${f.kategorie.name} › ${f.gruppe.titel})`).join(', ')}`);
}

export function findeKategorie(karte: Speisekarte, suche: string): Kategorie {
  const q = norm(suche);
  const k =
    karte.kategorien.find(k => k.id === suche.trim()) ||
    karte.kategorien.find(k => norm(k.name) === q) ||
    (() => {
      const t = karte.kategorien.filter(k => norm(k.name).includes(q));
      return t.length === 1 ? t[0] : undefined;
    })();
  if (!k) throw new EingabeFehler(`Keine Kategorie „${suche}“. Kategorien: ${karte.kategorien.map(k => `${k.id} (${k.name})`).join(', ')}`);
  return k;
}

/* ---------- Prüfen ---------- */

const PREIS_TEIL = /^\d{1,3}(,\d{2})?$/;

/** Preise vereinheitlichen: "5" → "5,00", "5.5" → "5,50". Mehrere Preise mit " / " trennen, Zusätze wie "(Fl.)" bleiben. */
export function preis(input: string): string {
  let p = input.trim().replace(/\s*€\s*/g, '').replace(/\s*\/\s*/g, ' / ');
  if (p === '') return '';
  p = p
    .split(' / ')
    .map(teil => {
      const m = teil.match(/^(\d{1,3})(?:[.,](\d{1,2}))?(\s*\(.+\))?$/);
      if (!m) return teil;
      const cents = (m[2] || '00').padEnd(2, '0');
      return `${m[1]},${cents}${m[3] ? ' ' + m[3].trim() : ''}`;
    })
    .join(' / ');
  const ok = p.split(' / ').every(t => PREIS_TEIL.test(t.replace(/\s*\(.+\)$/, '')));
  if (!ok) throw new EingabeFehler(`Preis „${input}“ nicht verstanden. Beispiele: "5,00", "3,20 / 5,90", "79,00 (Fl.)".`);
  return p;
}

export function text(input: string | undefined, feld: string, max: number): string {
  const t = (input ?? '').replace(/\s+/g, ' ').trim();
  if (t.length > max) throw new EingabeFehler(`${feld} ist zu lang (höchstens ${max} Zeichen).`);
  if (/[<>]|\{\{|\}\}/.test(t)) throw new EingabeFehler(`${feld} darf keine spitzen oder doppelten geschweiften Klammern enthalten.`);
  return t;
}

export function uhrzeit(input: string, feld: string): string {
  const m = input.trim().replace(/\s*uhr$/i, '').match(/^(\d{1,2})(?:[:.](\d{2}))?$/);
  if (!m) throw new EingabeFehler(`${feld} „${input}“ ist keine Uhrzeit (z. B. 9:30 oder 21).`);
  const h = Number(m[1]),
    min = Number(m[2] || 0);
  if (h > 24 || min > 59 || (h === 24 && min > 0)) throw new EingabeFehler(`${feld} „${input}“ ist keine gültige Uhrzeit.`);
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function tagName(input: string): string {
  const q = input.trim().toLowerCase();
  const t = TAGE.find(t => t.toLowerCase() === q || t.toLowerCase().slice(0, 2) === q.slice(0, 2));
  if (!t) throw new EingabeFehler(`„${input}“ ist kein Wochentag.`);
  return t;
}

/* ---------- Anzeige ---------- */

export function artikelZeile(a: Artikel) {
  return `- ${a.name}${a.beschreibung ? ` – ${a.beschreibung}` : ''}${a.preis ? ` · ${a.preis} €` : ''}  [id: ${a.id}]`;
}

export function zeitenText(z: Oeffnungszeiten) {
  return (
    z.tage.map(t => `- ${t.tag}: ${t.geschlossen ? 'geschlossen' : `${t.von} – ${t.bis} Uhr`}`).join('\n') +
    (z.hinweis ? `\nHinweis: ${z.hinweis}` : '') +
    (z.sondertage?.length
      ? `\n\nSondertage (gehen vor, verschwinden danach automatisch):\n${z.sondertage.map(s => `- ${s.datum} ${s.name}: ${s.geschlossen ? 'geschlossen' : `${s.von} – ${s.bis} Uhr`}${s.hinweis ? ` (${s.hinweis})` : ''}`).join('\n')}`
      : '') +
    (z.meldungen?.length ? `\n\nMeldungen oben auf der Seite:\n${z.meldungen.map(m => `- ${m.titel}: ${m.text}${m.bis ? ` (bis ${m.bis.replace('T', ' ')})` : ''}`).join('\n')}` : '')
  );
}
