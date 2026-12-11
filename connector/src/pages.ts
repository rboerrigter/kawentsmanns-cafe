/* Texte in den HTML-Seiten finden und ersetzen, Dateien prüfen. */
import { EingabeFehler } from './menu';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '' };

export function decode(s: string) {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
export function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Bereich der Seite, in dem sichtbare Inhalte stehen: das Template der Entwürfe bzw. der <body>. */
function contentRange(html: string): [number, number] {
  const tpl = html.indexOf('<template id="dc-tpl">');
  if (tpl >= 0) return [tpl + '<template id="dc-tpl">'.length, html.indexOf('</template>', tpl)];
  const body = html.search(/<body[^>]*>/i);
  const start = body >= 0 ? html.indexOf('>', body) + 1 : 0;
  const end = html.search(/<\/body>/i);
  return [start, end >= 0 ? end : html.length];
}

/** Bereiche, die kein sichtbarer Text sind (style, script, helmet). */
function skipRanges(html: string, start: number, end: number): [number, number][] {
  const out: [number, number][] = [];
  const re = /<(style|script|helmet)\b[^>]*>[\s\S]*?<\/\1>/gi;
  re.lastIndex = start;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && m.index < end) out.push([m.index, m.index + m[0].length]);
  return out;
}

/** Alle sichtbaren Textstücke der Seite, ohne Platzhalter für Speisekarte & Co. */
export function sichtbareTexte(html: string): string[] {
  const [start, end] = contentRange(html);
  const skips = skipRanges(html, start, end);
  const out: string[] = [];
  const re = />([^<>]+)</g;
  re.lastIndex = start - 1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && m.index < end) {
    if (skips.some(([a, b]) => m!.index >= a && m!.index < b)) continue;
    const t = decode(m[1]).replace(/\s+/g, ' ').trim();
    if (!t || t.includes('{{')) continue;
    if (!out.includes(t)) out.push(t);
    re.lastIndex = m.index + m[0].length - 1;
  }
  return out;
}

/** Fundstellen von `alt` im sichtbaren Text (nicht in Tags, Attributen, Styles oder Skripten). */
function fundstellen(html: string, needle: string): number[] {
  const [start, end] = contentRange(html);
  const skips = skipRanges(html, start, end);
  const out: number[] = [];
  let i = html.indexOf(needle, start);
  while (i >= 0 && i + needle.length <= end) {
    const inTag = html.lastIndexOf('<', i) > html.lastIndexOf('>', i);
    const inSkip = skips.some(([a, b]) => i >= a && i < b);
    if (!inTag && !inSkip) out.push(i);
    i = html.indexOf(needle, i + needle.length);
  }
  return out;
}

export function ersetzeText(html: string, alt: string, neu: string, alle: boolean): { html: string; anzahl: number } {
  const altT = alt.trim();
  if (!altT) throw new EingabeFehler('Der alte Text ist leer.');
  if (/[<>]|\{\{|\}\}/.test(neu)) throw new EingabeFehler('Der neue Text darf keine spitzen oder doppelten geschweiften Klammern enthalten.');
  if (neu.length > 2000) throw new EingabeFehler('Der neue Text ist zu lang (höchstens 2000 Zeichen).');
  // Im Quelltext stehen Sonderzeichen teils als Entities (&amp;), daher beide Schreibweisen versuchen.
  const varianten = [...new Set([escapeHtml(altT), altT])];
  for (const needle of varianten) {
    const pos = fundstellen(html, needle);
    if (pos.length === 0) continue;
    if (pos.length > 1 && !alle)
      throw new EingabeFehler(
        `Der Text kommt ${pos.length}-mal auf der Seite vor. Entweder mehr vom umgebenden Text angeben, damit er eindeutig ist, oder alle=true setzen.`,
      );
    let out = html;
    for (const p of [...pos].reverse()) out = out.slice(0, p) + escapeHtml(neu) + out.slice(p + needle.length);
    return { html: out, anzahl: pos.length };
  }
  throw new EingabeFehler(
    'Diesen Text gibt es auf der Seite nicht genau so. Mit texte_anzeigen die genaue Schreibweise nachsehen. ' +
      'Ein Text, der über einen Zeilenumbruch oder eine Hervorhebung geht, muss in Teilen ersetzt werden. ' +
      'Speisekarte und Öffnungszeiten haben eigene Werkzeuge.',
  );
}

/* ---------- Dateien prüfen ---------- */

export type Bildformat = 'jpg' | 'png' | 'webp';

export function bildformat(b: Uint8Array): Bildformat | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50)
    return 'webp';
  return null;
}

export function istPdf(b: Uint8Array) {
  return b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46; // %PDF
}

/** Breite × Höhe eines JPG/PNG (für Hinweise, keine Pflicht). */
export function bildgroesse(b: Uint8Array): { w: number; h: number } | null {
  if (bildformat(b) === 'png') return { w: (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19], h: (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23] };
  if (bildformat(b) === 'jpg') {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      const len = (b[i + 2] << 8) | b[i + 3];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
        return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
      i += 2 + len;
    }
  }
  return null;
}

export function mb(bytes: number) {
  return (bytes / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' MB';
}
