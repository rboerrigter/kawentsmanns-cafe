/* Bilder und Speisekarten-PDF austauschen (gemeinsam für Upload-Seite und URL-Übernahme). */
import type { Env } from './env';
import { Repo, type Change } from './github';
import { EingabeFehler } from './menu';
import { bildformat, bildgroesse, istPdf, mb } from './pages';

export const PDF_ZIEL = 'speisekarte-pdf';
const MAX_BILD = 8 * 1024 * 1024;
const MAX_PDF = 25 * 1024 * 1024;

export interface Bild {
  name: string;
  pfad: string;
  groesse: number;
  url: string;
  verwendetIn: string[];
}

export async function bilderListe(env: Env, repo: Repo, ref?: string): Promise<Bild[]> {
  const dateien = (await repo.listDir(env.BILDER_ORDNER, ref)).filter(f => f.type === 'file' && /\.(jpe?g|png|webp|gif|svg)$/i.test(f.name));
  const seiten = await Promise.all(
    Object.entries(env.SEITEN).map(async ([name, pfad]) => [name, (await repo.readText(pfad, ref)) || ''] as const),
  );
  return dateien.map(f => ({
    name: f.name,
    pfad: f.path,
    groesse: f.size,
    url: env.SITE_URL.replace(/\/?$/, '/') + f.path,
    verwendetIn: seiten.filter(([, html]) => html.includes('img/' + f.name)).map(([n]) => n),
  }));
}

/** Beschreibung eines Ziels für Upload-Seite und Antworten. */
export async function zielInfo(env: Env, repo: Repo, ziel: string): Promise<{ titel: string; vorschau?: string; art: 'pdf' | 'bild' }> {
  if (ziel === PDF_ZIEL) return { titel: 'Speisekarte (PDF)', art: 'pdf', vorschau: env.SITE_URL.replace(/\/?$/, '/') + env.SPEISEKARTE_PDF };
  const bild = (await bilderListe(env, repo)).find(b => b.name === ziel);
  if (!bild) throw new EingabeFehler(`Es gibt kein Bild „${ziel}“. Mit bilder_auflisten die Namen nachsehen. Für die PDF-Speisekarte „${PDF_ZIEL}“ angeben.`);
  return { titel: `Bild „${bild.name}“`, art: 'bild', vorschau: bild.url };
}

export async function pruefeZiel(env: Env, repo: Repo, ziel: string) {
  await zielInfo(env, repo, ziel);
}

/** Datei prüfen und als einen Commit ins Repo schreiben. Gibt eine Antwort für Mitarbeitende zurück. */
export async function ersetzeDatei(env: Env, repo: Repo, ziel: string, bytes: Uint8Array, wer: string): Promise<string> {
  const seiteUrl = env.SITE_URL;
  if (ziel === PDF_ZIEL) {
    if (!istPdf(bytes)) throw new EingabeFehler('Die Datei ist keine PDF.');
    if (bytes.length > MAX_PDF) throw new EingabeFehler(`Die PDF ist ${mb(bytes.length)} groß, erlaubt sind ${mb(MAX_PDF)}. Bitte kleiner exportieren.`);
    const r = await repo.update(
      async () => ({ changes: [{ path: env.SPEISEKARTE_PDF, content: bytes }], message: 'Speisekarten-PDF ausgetauscht', result: {} }),
      wer,
    );
    return (
      `Die Speisekarten-PDF ist ausgetauscht (${mb(bytes.length)}, Änderung ${r.commit.sha.slice(0, 7)}). ` +
      `In ca. 1–2 Minuten ist sie hier abrufbar: ${seiteUrl.replace(/\/?$/, '/')}${env.SPEISEKARTE_PDF}` +
      (bytes.length > 5 * 1024 * 1024 ? '\nTipp: Für das Handy ist eine kleinere PDF (unter 5 MB, „Kleinste Dateigröße“ beim Export) angenehmer.' : '')
    );
  }

  const fmt = bildformat(bytes);
  if (!fmt) throw new EingabeFehler('Die Datei ist kein JPG-, PNG- oder WebP-Bild.');
  if (bytes.length > MAX_BILD) throw new EingabeFehler(`Das Bild ist ${mb(bytes.length)} groß, erlaubt sind ${mb(MAX_BILD)}. Bitte vorher verkleinern.`);

  const r = await repo.update(async ref => {
    const bilder = await bilderListe(env, repo, ref);
    const alt = bilder.find(b => b.name === ziel);
    if (!alt) throw new EingabeFehler(`Es gibt kein Bild „${ziel}“ (mehr).`);
    const altExt = ziel.split('.').pop()!.toLowerCase().replace('jpeg', 'jpg');
    const changes: Change[] = [];
    let neuName = ziel;
    if (altExt !== fmt) {
      // Anderes Format: neuer Dateiname, Verweise in allen Seiten anpassen, alte Datei löschen.
      const stamm = ziel.replace(/\.[^.]+$/, '');
      neuName = `${stamm}.${fmt}`;
      for (let i = 2; bilder.some(b => b.name === neuName); i++) neuName = `${stamm}-${i}.${fmt}`;
      for (const pfad of Object.values(env.SEITEN)) {
        const html = await repo.readText(pfad, ref);
        if (html && html.includes('img/' + ziel)) changes.push({ path: pfad, content: html.split('img/' + ziel).join('img/' + neuName) });
      }
      changes.push({ path: alt.pfad });
    }
    changes.push({ path: `${env.BILDER_ORDNER}/${neuName}`, content: bytes });
    return { changes, message: `Bild ausgetauscht: ${ziel}${neuName !== ziel ? ` → ${neuName}` : ''}`, result: { neuName, verwendetIn: alt.verwendetIn } };
  }, wer);

  const dim = bildgroesse(bytes);
  const tipps: string[] = [];
  if (dim && dim.w > 2400) tipps.push(`Das Bild ist ${dim.w} px breit. 1800 px reichen; kleiner lädt die Seite schneller.`);
  else if (bytes.length > 1.5 * 1024 * 1024) tipps.push(`Das Bild ist ${mb(bytes.length)} groß. Unter 1 MB lädt die Seite schneller.`);
  if (dim && dim.w < 800) tipps.push(`Das Bild ist nur ${dim.w} px breit und kann auf großen Bildschirmen unscharf wirken.`);
  return (
    `Das Bild ist ausgetauscht${r.neuName !== ziel ? ` (neuer Dateiname ${r.neuName}, Verweise angepasst)` : ''}, Änderung ${r.commit.sha.slice(0, 7)}. ` +
    `Zu sehen auf: ${r.verwendetIn.join(', ') || 'keiner Seite (das Bild wird derzeit nicht verwendet)'}. ` +
    `Die Website zeigt es in ca. 1–2 Minuten: ${seiteUrl}` +
    (tipps.length ? '\nHinweis: ' + tipps.join(' ') : '')
  );
}
