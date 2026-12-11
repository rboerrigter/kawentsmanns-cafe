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
| `entwuerfe/dc-runtime.js` | Kleiner Renderer für Speisekarten-Reiter, Öffnungsstatus und Umschalter |
| `design-quellen/` | Originaldateien der Entwürfe aus Claude Design (`.dc.html`) |
| `assets/` | Ausgangsmaterial: Logos, Speisekarte 2026 (PDF), Fotos, Illustrationen |

## Lokal ansehen

Die Seiten sind statisch. Zum Ansehen im Projektordner einen kleinen Webserver starten:

```
python -m http.server 8765
```

und <http://localhost:8765/> öffnen.

## Vor dem Livegang offen

- Gästezitate sind sinngemäß aus öffentlichen Google-/Presse-Stimmen übernommen → durch freigegebene Zitate ersetzen.
- Platzhalter für neue Fotos (Kuchenvitrine, Terrasse an der Aa, Karte) füllen.
- Angaben aus Presseberichten bestätigen (Stempel Weichert, Zirkuszelt, Münster-Häuschen, Hunde willkommen, Kunst- & Kulturabende).
- Google Fonts für den Livebetrieb lokal einbinden (DSGVO), Impressum-Link verdrahten.
- Instagram: Café und Manufaktur nutzen gemeinsam **@kawentsmann**.
