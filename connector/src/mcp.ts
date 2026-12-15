import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker-provider.js';
import { z } from 'zod';
import type { Env, Props } from './env';
import { Repo, RepoError, type Change } from './github';
import {
  EingabeFehler,
  type Oeffnungszeiten,
  type Speisekarte,
  alleArtikel,
  artikelZeile,
  findeArtikel,
  findeGruppe,
  findeKategorie,
  newId,
  preis,
  slug,
  tagName,
  text,
  toJson,
  uhrzeit,
  zeitenText,
} from './menu';
import { ersetzeText, sichtbareTexte, mb } from './pages';
import { PDF_ZIEL, bilderListe, ersetzeDatei, pruefeZiel } from './dateien';

const ANLEITUNG = `Redaktion der Website von Kawentsmanns Café & Tagesbar.
Mitarbeitende ohne Technikkenntnisse ändern hier Speisekarte, Öffnungszeiten, Texte, Bilder und die Speisekarten-PDF.
- Jede Änderung wird sofort gespeichert und ist nach ca. 1–2 Minuten auf der Website zu sehen. Sag das nach jeder Änderung.
- Speisekarte und Öffnungszeiten nur mit den Speisekarten- bzw. Öffnungszeiten-Werkzeugen ändern, nie mit text_ersetzen.
- Gäste werden geduzt, die Anrede immer groß: Du, Dich, Dir, Dein, Ihr, Euch, Euer.
- Preise in Euro mit Komma, ohne €-Zeichen: "5,50", mehrere Größen "3,20 / 5,90".
- Ist unklar, welcher Artikel gemeint ist, erst speisekarte_anzeigen mit suche aufrufen.
- Vor dem Entfernen von Artikeln oder Gruppen und vor aenderung_rueckgaengig kurz nachfragen.
- Bilder und die PDF kann niemand im Chat direkt übergeben: Mit upload_link_erstellen einen Link erzeugen, den die Person öffnet und dort die Datei auswählt. Liegt die Datei schon öffentlich im Netz, geht auch datei_von_url_uebernehmen.
- Die Speisekarten-PDF gestaltet das Team selbst. Sie wird nicht automatisch aus der Online-Speisekarte erzeugt: Bei Preisänderungen daran erinnern, dass auch die PDF aktualisiert werden sollte.
- Wurde etwas versehentlich geändert, zeigt aenderungen_anzeigen die letzten Änderungen; aenderung_rueckgaengig macht eine davon rückgängig.`;

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

export function buildServer(env: Env, props: Props, origin: string) {
  const repo = new Repo(env);
  const wer = props.name;
  const site = env.SITE_URL;
  const fertig = (was: string, sha: string) => `${was}\nGespeichert (Änderung ${sha.slice(0, 7)}). Auf der Website in ca. 1–2 Minuten sichtbar: ${site}`;

  const server = new McpServer(
    { name: 'kawentsmann-redaktion', title: 'Kawentsmanns Café – Website-Redaktion', version: '1.0.0' },
    { instructions: ANLEITUNG, jsonSchemaValidator: new CfWorkerJsonSchemaValidator() },
  );

  const run =
    <A>(fn: (args: A) => Promise<string>) =>
    async (args: A): Promise<ToolResult> => {
      try {
        return { content: [{ type: 'text', text: await fn(args) }] };
      } catch (e) {
        const msg =
          e instanceof EingabeFehler
            ? e.message
            : e instanceof RepoError
              ? `Speichern fehlgeschlagen: ${e.message}`
              : `Unerwarteter Fehler: ${(e as Error)?.message || e}`;
        if (!(e instanceof EingabeFehler)) console.error(e);
        return { content: [{ type: 'text', text: msg }], isError: true };
      }
    };

  /* ---------- Speisekarte ---------- */

  const ladeKarte = async (ref?: string) => {
    const t = await repo.readText(env.SPEISEKARTE_JSON, ref);
    if (!t) throw new RepoError(`${env.SPEISEKARTE_JSON} fehlt im Repository.`);
    return JSON.parse(t) as Speisekarte;
  };
  const aendereKarte = (fn: (karte: Speisekarte) => { message: string; antwort: string }) =>
    repo.update(async ref => {
      const karte = await ladeKarte(ref);
      const vorher = toJson(karte);
      const { message, antwort } = fn(karte);
      const nachher = toJson(karte);
      if (vorher === nachher) throw new EingabeFehler('Das steht schon so in der Speisekarte. Es wurde nichts geändert.');
      return { changes: [{ path: env.SPEISEKARTE_JSON, content: nachher }], message: `Speisekarte: ${message}`, result: { antwort } };
    }, wer).then(r => fertig(r.antwort, r.commit.sha));

  server.registerTool(
    'speisekarte_anzeigen',
    {
      title: 'Speisekarte anzeigen',
      description:
        'Zeigt die Online-Speisekarte mit Kategorien, Gruppen, Artikeln, Preisen und Kennungen (id). Mit suche nur passende Artikel, mit kategorie nur eine Kategorie. Ohne Angaben: Überblick über alle Kategorien und Gruppen.',
      inputSchema: {
        suche: z.string().optional().describe('Teil eines Artikelnamens oder einer Beschreibung, z. B. "chai"'),
        kategorie: z.string().optional().describe('Kategorie-Kennung oder -Name, z. B. "kaffee" oder "Kaffee & Tee"'),
      },
      annotations: { readOnlyHint: true },
    },
    run(async ({ suche, kategorie }: { suche?: string; kategorie?: string }) => {
      const karte = await ladeKarte();
      if (suche) {
        const q = suche.toLowerCase();
        const t = alleArtikel(karte).filter(f => `${f.artikel.name} ${f.artikel.beschreibung}`.toLowerCase().includes(q));
        if (!t.length) return `Nichts zu „${suche}“ gefunden.`;
        return t.map(f => `${artikelZeile(f.artikel)}  (${f.kategorie.name} › ${f.gruppe.titel}, Gruppe ${f.gruppe.id})`).join('\n');
      }
      if (kategorie) {
        const k = findeKategorie(karte, kategorie);
        return (
          `# ${k.name} [id: ${k.id}]\n\n` +
          k.gruppen.map(g => `## ${g.titel} [id: ${g.id}]${g.hinweis ? `\n${g.hinweis}` : ''}\n${g.artikel.map(artikelZeile).join('\n') || '(keine Artikel)'}`).join('\n\n')
        );
      }
      return (
        'Kategorien und Gruppen (Details mit kategorie, Artikel finden mit suche):\n\n' +
        karte.kategorien
          .map(k => `# ${k.name} [id: ${k.id}]\n${k.gruppen.map(g => `- ${g.titel} [id: ${g.id}] – ${g.artikel.length} Artikel`).join('\n')}`)
          .join('\n\n')
      );
    }),
  );

  server.registerTool(
    'artikel_aendern',
    {
      title: 'Artikel ändern',
      description: 'Ändert Name, Beschreibung und/oder Preis eines Artikels der Speisekarte. Nur die angegebenen Felder ändern sich. Eine leere Beschreibung ("") entfernt sie.',
      inputSchema: {
        artikel: z.string().describe('Kennung (id) oder genauer Name des Artikels, z. B. "iced-chai-latte" oder "Iced Chai Latte"'),
        name: z.string().optional().describe('Neuer Name'),
        beschreibung: z.string().optional().describe('Neue Beschreibung (Zutaten, Größe …)'),
        preis: z.string().optional().describe('Neuer Preis, z. B. "5,50" oder "3,20 / 5,90"'),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    run(async (a: { artikel: string; name?: string; beschreibung?: string; preis?: string }) => {
      if (a.name === undefined && a.beschreibung === undefined && a.preis === undefined) throw new EingabeFehler('Bitte angeben, was sich ändern soll: name, beschreibung oder preis.');
      return aendereKarte(karte => {
        const f = findeArtikel(karte, a.artikel);
        const vorher = { ...f.artikel };
        const teile: string[] = [];
        if (a.name !== undefined) {
          const n = text(a.name, 'Name', 120);
          if (!n) throw new EingabeFehler('Der Name darf nicht leer sein. Zum Entfernen artikel_entfernen nutzen.');
          f.artikel.name = n;
          if (n !== vorher.name) teile.push(`Name „${vorher.name}“ → „${n}“`);
        }
        if (a.beschreibung !== undefined) {
          f.artikel.beschreibung = text(a.beschreibung, 'Beschreibung', 300);
          if (f.artikel.beschreibung !== vorher.beschreibung) teile.push(`Beschreibung → „${f.artikel.beschreibung || '(leer)'}“`);
        }
        if (a.preis !== undefined) {
          f.artikel.preis = preis(a.preis);
          if (f.artikel.preis !== vorher.preis) teile.push(`Preis ${vorher.preis || '–'} → ${f.artikel.preis || '–'}`);
        }
        return {
          message: `„${vorher.name}“ ${teile.join(', ')}`,
          antwort: `Geändert in ${f.kategorie.name} › ${f.gruppe.titel}:\nvorher: ${artikelZeile(vorher)}\njetzt:  ${artikelZeile(f.artikel)}`,
        };
      });
    }),
  );

  server.registerTool(
    'artikel_hinzufuegen',
    {
      title: 'Artikel hinzufügen',
      description: 'Fügt der Speisekarte einen neuen Artikel in einer Gruppe hinzu (am Ende oder nach einem bestimmten Artikel). Zusätze wie Sirup oder Extra-Belag mit "+ " am Namensanfang.',
      inputSchema: {
        gruppe: z.string().describe('Kennung oder Titel der Gruppe, z. B. "gruppe-iced-kaffee-co" oder "Iced Kaffee & Co."'),
        name: z.string(),
        beschreibung: z.string().optional(),
        preis: z.string().optional().describe('z. B. "5,50"; leer lassen, wenn es keinen festen Preis gibt'),
        nach_artikel: z.string().optional().describe('Kennung oder Name des Artikels, hinter dem der neue stehen soll'),
      },
    },
    run(async (a: { gruppe: string; name: string; beschreibung?: string; preis?: string; nach_artikel?: string }) =>
      aendereKarte(karte => {
        const g = findeGruppe(karte, a.gruppe);
        const name = text(a.name, 'Name', 120);
        if (!name) throw new EingabeFehler('Der Name darf nicht leer sein.');
        const neu = { id: newId(karte, slug(name)), name, beschreibung: text(a.beschreibung, 'Beschreibung', 300), preis: preis(a.preis || '') };
        let pos = g.gruppe.artikel.length;
        if (a.nach_artikel) {
          const n = findeArtikel(karte, a.nach_artikel);
          if (n.gruppe !== g.gruppe) throw new EingabeFehler(`„${n.artikel.name}“ steht in einer anderen Gruppe (${n.gruppe.titel}).`);
          pos = n.index + 1;
        }
        g.gruppe.artikel.splice(pos, 0, neu);
        return { message: `„${name}“ hinzugefügt (${g.gruppe.titel})`, antwort: `Neu in ${g.kategorie.name} › ${g.gruppe.titel}:\n${artikelZeile(neu)}` };
      }),
    ),
  );

  server.registerTool(
    'artikel_entfernen',
    {
      title: 'Artikel entfernen',
      description: 'Nimmt einen Artikel aus der Speisekarte. Vorher mit der Person bestätigen.',
      inputSchema: { artikel: z.string().describe('Kennung (id) oder genauer Name des Artikels') },
      annotations: { destructiveHint: true },
    },
    run(async (a: { artikel: string }) =>
      aendereKarte(karte => {
        const f = findeArtikel(karte, a.artikel);
        f.gruppe.artikel.splice(f.index, 1);
        return { message: `„${f.artikel.name}“ entfernt (${f.gruppe.titel})`, antwort: `Entfernt aus ${f.kategorie.name} › ${f.gruppe.titel}:\n${artikelZeile(f.artikel)}` };
      }),
    ),
  );

  server.registerTool(
    'artikel_verschieben',
    {
      title: 'Artikel verschieben',
      description: 'Verschiebt einen Artikel an eine andere Stelle oder in eine andere Gruppe der Speisekarte.',
      inputSchema: {
        artikel: z.string(),
        gruppe: z.string().optional().describe('Zielgruppe; ohne Angabe bleibt der Artikel in seiner Gruppe'),
        nach_artikel: z.string().optional().describe('Artikel, hinter den er soll; "anfang" für ganz vorne; ohne Angabe ans Ende'),
      },
    },
    run(async (a: { artikel: string; gruppe?: string; nach_artikel?: string }) =>
      aendereKarte(karte => {
        const f = findeArtikel(karte, a.artikel);
        const ziel = a.gruppe ? findeGruppe(karte, a.gruppe).gruppe : f.gruppe;
        f.gruppe.artikel.splice(f.index, 1);
        let pos = ziel.artikel.length;
        if (a.nach_artikel?.toLowerCase() === 'anfang') pos = 0;
        else if (a.nach_artikel) {
          const n = findeArtikel(karte, a.nach_artikel);
          if (n.gruppe !== ziel) throw new EingabeFehler(`„${n.artikel.name}“ steht nicht in der Zielgruppe ${ziel.titel}.`);
          pos = n.index + 1;
        }
        ziel.artikel.splice(pos, 0, f.artikel);
        return { message: `„${f.artikel.name}“ verschoben (${ziel.titel})`, antwort: `„${f.artikel.name}“ steht jetzt in ${ziel.titel} an Position ${pos + 1}.` };
      }),
    ),
  );

  server.registerTool(
    'gruppe_bearbeiten',
    {
      title: 'Gruppe bearbeiten',
      description: 'Ändert Titel oder Hinweis einer Speisekarten-Gruppe (z. B. "Bis 17:00 Uhr" oder "0,2 l / 0,75 l"). Ein leerer Hinweis ("") entfernt ihn.',
      inputSchema: { gruppe: z.string(), titel: z.string().optional(), hinweis: z.string().optional() },
      annotations: { idempotentHint: true },
    },
    run(async (a: { gruppe: string; titel?: string; hinweis?: string }) =>
      aendereKarte(karte => {
        const g = findeGruppe(karte, a.gruppe);
        const alt = g.gruppe.titel;
        if (a.titel !== undefined) {
          const t = text(a.titel, 'Titel', 80);
          if (!t) throw new EingabeFehler('Der Titel darf nicht leer sein.');
          g.gruppe.titel = t;
        }
        if (a.hinweis !== undefined) g.gruppe.hinweis = text(a.hinweis, 'Hinweis', 400);
        return { message: `Gruppe „${alt}“ bearbeitet`, antwort: `Gruppe jetzt: ${g.gruppe.titel}${g.gruppe.hinweis ? ` – ${g.gruppe.hinweis}` : ''}` };
      }),
    ),
  );

  server.registerTool(
    'gruppe_hinzufuegen',
    {
      title: 'Gruppe hinzufügen',
      description: 'Legt in einer Kategorie der Speisekarte eine neue, leere Gruppe an (z. B. "Wintergetränke"). Danach mit artikel_hinzufuegen füllen.',
      inputSchema: {
        kategorie: z.string().describe('Kategorie-Kennung oder -Name'),
        titel: z.string(),
        hinweis: z.string().optional(),
        nach_gruppe: z.string().optional().describe('Gruppe, hinter der die neue stehen soll; ohne Angabe ans Ende'),
      },
    },
    run(async (a: { kategorie: string; titel: string; hinweis?: string; nach_gruppe?: string }) =>
      aendereKarte(karte => {
        const k = findeKategorie(karte, a.kategorie);
        const titel = text(a.titel, 'Titel', 80);
        if (!titel) throw new EingabeFehler('Der Titel darf nicht leer sein.');
        const neu = { id: newId(karte, slug('gruppe ' + titel)), titel, hinweis: text(a.hinweis, 'Hinweis', 400), artikel: [] };
        let pos = k.gruppen.length;
        if (a.nach_gruppe) {
          const n = findeGruppe(karte, a.nach_gruppe);
          if (n.kategorie !== k) throw new EingabeFehler(`Die Gruppe „${n.gruppe.titel}“ gehört zu ${n.kategorie.name}.`);
          pos = n.index + 1;
        }
        k.gruppen.splice(pos, 0, neu);
        return { message: `Gruppe „${titel}“ angelegt (${k.name})`, antwort: `Neue Gruppe „${titel}“ [id: ${neu.id}] in ${k.name}.` };
      }),
    ),
  );

  server.registerTool(
    'gruppe_entfernen',
    {
      title: 'Gruppe entfernen',
      description: 'Entfernt eine Gruppe aus der Speisekarte. Enthält sie noch Artikel, nur mit mit_artikeln=true. Vorher mit der Person bestätigen.',
      inputSchema: { gruppe: z.string(), mit_artikeln: z.boolean().optional() },
      annotations: { destructiveHint: true },
    },
    run(async (a: { gruppe: string; mit_artikeln?: boolean }) =>
      aendereKarte(karte => {
        const g = findeGruppe(karte, a.gruppe);
        if (g.gruppe.artikel.length && !a.mit_artikeln)
          throw new EingabeFehler(`Die Gruppe „${g.gruppe.titel}“ enthält noch ${g.gruppe.artikel.length} Artikel. Zum Entfernen samt Artikeln mit_artikeln=true setzen.`);
        g.kategorie.gruppen.splice(g.index, 1);
        return { message: `Gruppe „${g.gruppe.titel}“ entfernt`, antwort: `Gruppe „${g.gruppe.titel}“ entfernt (${g.gruppe.artikel.length} Artikel).` };
      }),
    ),
  );

  /* ---------- Öffnungszeiten ---------- */

  const ladeZeiten = async (ref?: string) => {
    const t = await repo.readText(env.OEFFNUNGSZEITEN_JSON, ref);
    if (!t) throw new RepoError(`${env.OEFFNUNGSZEITEN_JSON} fehlt im Repository.`);
    return JSON.parse(t) as Oeffnungszeiten;
  };

  server.registerTool(
    'oeffnungszeiten_anzeigen',
    { title: 'Öffnungszeiten anzeigen', description: 'Zeigt die Öffnungszeiten der Website.', annotations: { readOnlyHint: true } },
    run(async () => zeitenText(await ladeZeiten())),
  );

  server.registerTool(
    'oeffnungszeiten_aendern',
    {
      title: 'Öffnungszeiten ändern',
      description:
        'Ändert die Öffnungszeiten einzelner Wochentage und/oder den Hinweis (z. B. "Am 24.12. geschlossen"; "" entfernt ihn). Die Zeiten in Statusanzeige, Tabelle und Fußzeile passen sich automatisch an. Fließtexte, die Uhrzeiten nennen, werden in der Antwort aufgelistet und müssen ggf. mit text_ersetzen angepasst werden.',
      inputSchema: {
        tage: z
          .array(
            z.object({
              tag: z.string().describe('Wochentag, z. B. "Freitag"'),
              von: z.string().optional().describe('z. B. "9:30"'),
              bis: z.string().optional().describe('z. B. "23:00"; Mitternacht = "24:00"'),
              geschlossen: z.boolean().optional().describe('true = ganzer Tag geschlossen'),
            }),
          )
          .optional(),
        hinweis: z.string().optional(),
      },
      annotations: { idempotentHint: true },
    },
    run(async (a: { tage?: { tag: string; von?: string; bis?: string; geschlossen?: boolean }[]; hinweis?: string }) => {
      if (!a.tage?.length && a.hinweis === undefined) throw new EingabeFehler('Bitte Tage oder einen Hinweis angeben.');
      const r = await repo.update(async ref => {
        const z = await ladeZeiten(ref);
        const vorher = toJson(z);
        const alteZeiten = new Set(z.tage.flatMap(t => [t.von, t.bis].map(x => x.replace(/^0/, ''))));
        for (const t of a.tage || []) {
          const name = tagName(t.tag);
          const tag = z.tage.find(x => x.tag === name)!;
          if (t.geschlossen !== undefined) tag.geschlossen = t.geschlossen;
          if (t.von) tag.von = uhrzeit(t.von, 'von');
          if (t.bis) tag.bis = uhrzeit(t.bis, 'bis');
          if (!tag.geschlossen && tag.von >= tag.bis) throw new EingabeFehler(`${name}: „von“ (${tag.von}) muss vor „bis“ (${tag.bis}) liegen.`);
        }
        if (a.hinweis !== undefined) z.hinweis = text(a.hinweis, 'Hinweis', 160);
        const nachher = toJson(z);
        if (vorher === nachher) throw new EingabeFehler('Die Öffnungszeiten stehen schon so. Es wurde nichts geändert.');
        // Fließtexte mit alten Uhrzeiten suchen
        const funde: string[] = [];
        for (const [seite, pfad] of Object.entries(env.SEITEN)) {
          const html = await repo.readText(pfad, ref);
          if (!html) continue;
          for (const t of sichtbareTexte(html)) if ([...alteZeiten].some(u => t.includes(u)) || /\d{1,2} Uhr|täglich|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag/i.test(t)) funde.push(`- ${seite}: „${t}“`);
        }
        return {
          changes: [{ path: env.OEFFNUNGSZEITEN_JSON, content: nachher }],
          message: 'Öffnungszeiten geändert',
          result: { antwort: zeitenText(z), funde },
        };
      }, wer);
      return (
        fertig(`Öffnungszeiten jetzt:\n${r.antwort}`, r.commit.sha) +
        (r.funde.length ? `\n\nDiese Fließtexte nennen Uhrzeiten und stimmen evtl. nicht mehr (mit text_ersetzen anpassen):\n${r.funde.join('\n')}` : '')
      );
    }),
  );

  /* ---------- Texte ---------- */

  const seitePfad = (seite: string) => {
    const pfad = env.SEITEN[seite];
    if (!pfad) throw new EingabeFehler(`Seite „${seite}“ gibt es nicht. Seiten: ${Object.keys(env.SEITEN).join(', ')}`);
    return pfad;
  };

  server.registerTool(
    'texte_anzeigen',
    {
      title: 'Texte einer Seite anzeigen',
      description:
        'Listet alle festen Texte einer Seite (Überschriften, Absätze, Buttons) in der genauen Schreibweise, die text_ersetzen braucht. Ohne seite: Liste der Seiten. Speisekarte und Öffnungszeiten erscheinen hier nicht, sie haben eigene Werkzeuge.',
      inputSchema: { seite: z.string().optional().describe(`Eine von: ${Object.keys(env.SEITEN).join(', ')}`) },
      annotations: { readOnlyHint: true },
    },
    run(async ({ seite }: { seite?: string }) => {
      if (!seite) return `Seiten:\n${Object.entries(env.SEITEN).map(([k, p]) => `- ${k}: ${site.replace(/\/?$/, '/')}${p.replace(/index\.html$/, '')}`).join('\n')}`;
      const html = await repo.readText(seitePfad(seite));
      if (!html) throw new RepoError(`Seite ${seite} nicht gefunden.`);
      return sichtbareTexte(html).map(t => `- ${t}`).join('\n');
    }),
  );

  server.registerTool(
    'text_ersetzen',
    {
      title: 'Text ersetzen',
      description:
        'Ersetzt einen festen Text auf einer Seite (oder mit seite="alle" auf allen Seiten). alter_text muss genau so auf der Seite stehen (siehe texte_anzeigen) und eindeutig sein; kommt er mehrfach vor, mehr Text angeben oder alle=true. Nicht für Speisekarte oder Öffnungszeiten.',
      inputSchema: {
        seite: z.string().describe(`Eine von: ${Object.keys(env.SEITEN).join(', ')} oder "alle"`),
        alter_text: z.string(),
        neuer_text: z.string(),
        alle: z.boolean().optional().describe('true = jedes Vorkommen ersetzen'),
      },
    },
    run(async (a: { seite: string; alter_text: string; neuer_text: string; alle?: boolean }) => {
      const neu = a.neuer_text.replace(/\s+/g, ' ').trim();
      if (!neu) throw new EingabeFehler('Der neue Text ist leer. Ganze Abschnitte zu entfernen geht hier nicht, das muss im Design geändert werden.');
      const seiten = a.seite === 'alle' ? Object.keys(env.SEITEN) : [a.seite];
      seiten.forEach(seitePfad);
      const r = await repo.update(async ref => {
        const changes: Change[] = [];
        const treffer: string[] = [];
        let letzterFehler: Error | null = null;
        for (const s of seiten) {
          const pfad = seitePfad(s);
          const html = await repo.readText(pfad, ref);
          if (!html) continue;
          try {
            const { html: out, anzahl } = ersetzeText(html, a.alter_text, neu, !!a.alle);
            changes.push({ path: pfad, content: out });
            treffer.push(`${s} (${anzahl}×)`);
          } catch (e) {
            if (seiten.length === 1 || !(e instanceof EingabeFehler) || !e.message.startsWith('Diesen Text gibt es')) throw e;
            letzterFehler = e;
          }
        }
        if (!changes.length) throw letzterFehler || new EingabeFehler('Text nicht gefunden.');
        const kurz = (s: string) => (s.length > 50 ? s.slice(0, 47) + '…' : s);
        return { changes, message: `Text: „${kurz(a.alter_text.trim())}“ → „${kurz(neu)}“`, result: { treffer } };
      }, wer);
      return fertig(`Ersetzt auf: ${r.treffer.join(', ')}\nneu: „${neu}“`, r.commit.sha);
    }),
  );

  /* ---------- Bilder & PDF ---------- */

  server.registerTool(
    'bilder_auflisten',
    {
      title: 'Bilder auflisten',
      description: 'Listet alle Bilder der Website mit Dateiname, Größe, Vorschau-Link und den Seiten, auf denen sie vorkommen. Den Dateinamen braucht upload_link_erstellen.',
      annotations: { readOnlyHint: true },
    },
    run(async () => {
      const bilder = await bilderListe(env, repo);
      return (
        bilder.map(b => `- ${b.name} (${mb(b.groesse)}) – ${b.verwendetIn.length ? 'auf ' + b.verwendetIn.join(', ') : 'nicht verwendet'} – ${b.url}`).join('\n') +
        `\n\nSpeisekarten-PDF: Ziel „${PDF_ZIEL}“ – ${site.replace(/\/?$/, '/')}${env.SPEISEKARTE_PDF}`
      );
    }),
  );

  server.registerTool(
    'upload_link_erstellen',
    {
      title: 'Upload-Link erstellen',
      description: `Erzeugt einen Link (30 Minuten gültig, einmal nutzbar), über den die Person ein Bild oder die Speisekarten-PDF hochlädt. Die neue Datei ersetzt das gewählte Ziel. Ziel: Dateiname aus bilder_auflisten (z. B. "innenraum.jpg") oder "${PDF_ZIEL}". Den Link der Person zum Anklicken geben.`,
      inputSchema: { ziel: z.string() },
    },
    run(async ({ ziel }: { ziel: string }) => {
      await pruefeZiel(env, repo, ziel);
      const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
      await env.OAUTH_KV.put(`upload:${token}`, JSON.stringify({ ziel, wer }), { expirationTtl: 1800 });
      return `Upload-Link für ${ziel === PDF_ZIEL ? 'die Speisekarten-PDF' : `das Bild „${ziel}“`} (30 Minuten gültig, einmal nutzbar):\n${origin}/hochladen/${token}`;
    }),
  );

  server.registerTool(
    'datei_von_url_uebernehmen',
    {
      title: 'Datei aus dem Netz übernehmen',
      description: `Lädt ein Bild (JPG, PNG, WebP) oder eine PDF von einer öffentlichen https-Adresse und ersetzt damit ein Bild bzw. die Speisekarten-PDF (Ziel "${PDF_ZIEL}"). Nur für Dateien, die das Café verwenden darf.`,
      inputSchema: { ziel: z.string(), url: z.string().url() },
    },
    run(async ({ ziel, url }: { ziel: string; url: string }) => {
      if (!url.startsWith('https://')) throw new EingabeFehler('Nur https-Adressen sind erlaubt.');
      await pruefeZiel(env, repo, ziel);
      const res = await fetch(url, { redirect: 'follow' });
      if (!res.ok) throw new EingabeFehler(`Die Adresse liefert keinen Inhalt (HTTP ${res.status}).`);
      const len = Number(res.headers.get('content-length') || 0);
      if (len > 25 * 1024 * 1024) throw new EingabeFehler(`Die Datei ist zu groß (${mb(len)}).`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      return ersetzeDatei(env, repo, ziel, bytes, wer);
    }),
  );

  /* ---------- Verlauf ---------- */

  server.registerTool(
    'aenderungen_anzeigen',
    {
      title: 'Letzte Änderungen',
      description: 'Zeigt die letzten Änderungen an der Website (wer, wann, was) und ob die neueste schon online ist.',
      inputSchema: { anzahl: z.number().int().min(1).max(50).optional() },
      annotations: { readOnlyHint: true },
    },
    run(async ({ anzahl }: { anzahl?: number }) => {
      const [log, build] = await Promise.all([repo.log(anzahl || 10), repo.pagesBuild()]);
      const fmt = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' });
      const zeilen = log.map(c => `- ${c.sha.slice(0, 7)} · ${c.date ? fmt.format(new Date(c.date)) : ''} · ${c.author}: ${c.message.split('\n')[0]}`);
      let status = '';
      if (build && log[0]) status = build.commit === log[0].sha && build.status === 'built' ? '\nDie neueste Änderung ist online.' : '\nDie neueste Änderung wird gerade veröffentlicht (ca. 1–2 Minuten).';
      return zeilen.join('\n') + status;
    }),
  );

  server.registerTool(
    'aenderung_rueckgaengig',
    {
      title: 'Änderung rückgängig machen',
      description:
        'Setzt die Dateien einer früheren Änderung (Kennung aus aenderungen_anzeigen) auf den Stand davor zurück. Spätere Änderungen an denselben Dateien gehen dabei ebenfalls verloren, deshalb vorher mit der Person bestätigen und am besten nur die neueste Änderung zurücknehmen.',
      inputSchema: { aenderung: z.string().describe('Kennung, z. B. "a1b2c3d"') },
      annotations: { destructiveHint: true },
    },
    run(async ({ aenderung }: { aenderung: string }) => {
      if (!/^[0-9a-f]{7,40}$/i.test(aenderung.trim())) throw new EingabeFehler('Die Kennung besteht aus 7 bis 40 Zeichen 0-9/a-f.');
      const c = await repo.commitFiles(aenderung.trim());
      if (!c.parent) throw new EingabeFehler('Diese Änderung kann nicht rückgängig gemacht werden.');
      const changes: Change[] = [];
      for (const f of c.files) {
        if (f.status === 'added') changes.push({ path: f.filename });
        else if (f.status === 'renamed' && f.previous_filename) {
          changes.push({ path: f.filename });
          changes.push({ path: f.previous_filename, content: (await repo.readBytes(f.previous_filename, c.parent))! });
        } else {
          const vorher = await repo.readBytes(f.filename, c.parent);
          changes.push(vorher ? { path: f.filename, content: vorher } : { path: f.filename });
        }
      }
      if (!changes.length) throw new EingabeFehler('Diese Änderung enthält keine Dateien.');
      const r = await repo.update(async () => ({ changes, message: `Rückgängig: ${c.message.split('\n')[0]}`, result: {} }), wer);
      return fertig(`Rückgängig gemacht: „${c.message.split('\n')[0]}“ (${c.files.length} Datei${c.files.length === 1 ? '' : 'en'}).`, r.commit.sha);
    }),
  );

  return server;
}
