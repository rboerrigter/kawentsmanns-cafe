# Kawentsmanns Café & Tagesbar – Website

Neue Website für das Café von [KAWENTSMANN](https://kawentsmann.de/) am Spiekerhof in Münster. Aktuell: drei Design-Entwürfe zur Abstimmung im Team.

## Inhalt

| Pfad | Was |
|---|---|
| `index.html` | Übersicht der drei Entwürfe |
| `entwuerfe/entwurf-a/` | Entwurf A – Speisekarten-Pop (Farben/Schriften der Speisekarte) |
| `entwuerfe/entwurf-b/` | Entwurf B – Werkstatt & Showroom (Stil von kawentsmann.de) |
| `entwuerfe/entwurf-c/` | Entwurf C – Tag & Abend (dunkle Abendstimmung, Tag/Abend-Umschalter) |
| `entwuerfe/img/` | Web-optimierte Bilder, die die Entwürfe verwenden |
| `entwuerfe/dc-runtime.js` | Kleiner Renderer: lädt Speisekarte und Öffnungszeiten, Reiter, Öffnungsstatus, Umschalter |
| `data/speisekarte.json` | Online-Speisekarte (eine Quelle für alle Seiten) |
| `data/oeffnungszeiten.json` | Öffnungszeiten und optionaler Hinweis (z. B. Feiertage) |
| `speisekarte/Speisekarte.pdf` | Vom Team gestaltete PDF-Speisekarte, auf die die Seiten verlinken |
| `connector/` | Claude-Connector, über den das Team Inhalte im Chat ändert ([Einrichtung](connector/ANLEITUNG.md), [Kurzanleitung fürs Team](connector/REDAKTION.md)) |
| `design-quellen/` | Originaldateien der Entwürfe aus Claude Design (`.dc.html`) |
| `assets/` | Ausgangsmaterial: Logos, Speisekarte 2026 (PDF), Fotos, Illustrationen |

## Lokal ansehen

Die Seiten sind statisch. Zum Ansehen im Projektordner einen kleinen Webserver starten:

```
python -m http.server 8765
```

und <http://localhost:8765/> öffnen.

## Inhalte ändern

Speisekarte, Öffnungszeiten, Texte, Bilder und die PDF ändert das Team über den Claude-Connector in [`connector/`](connector/ANLEITUNG.md). Von Hand geht es auch: `data/*.json` bearbeiten, committen, pushen. Die Seiten laden die Daten per `fetch`, deshalb lokal immer über den Webserver oben ansehen, nicht per Doppelklick.

## Vor dem Livegang offen

- Gästezitate sind sinngemäß aus öffentlichen Google-/Presse-Stimmen übernommen → durch freigegebene Zitate ersetzen.
- Platzhalter für neue Fotos (Kuchenvitrine, Terrasse an der Aa, Karte) füllen.
- Angaben aus Presseberichten bestätigen (Stempel Weichert, Zirkuszelt, Münster-Häuschen, Hunde willkommen, Kunst- & Kulturabende).
- Google Fonts für den Livebetrieb lokal einbinden (DSGVO), Impressum-Link verdrahten.
- Instagram: Café und Manufaktur nutzen gemeinsam **@kawentsmann**.
