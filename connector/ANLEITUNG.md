# Redaktions-Connector – Einrichtung

Mit diesem Connector ändert das Team Speisekarte, Öffnungszeiten, Texte, Bilder und die Speisekarten-PDF der Website direkt im Claude-Chat. Niemand braucht dafür Zugriff auf das Repository oder Codekenntnisse. Wie man ihn im Alltag benutzt, steht in [REDAKTION.md](REDAKTION.md).

## So funktioniert es

```
Claude-Chat ──► Connector (Cloudflare Worker) ──► GitHub-Repo (data/*.json, Bilder, PDF, HTML) ──► GitHub Pages
                 Login: Name + Teampasswort        ein Commit pro Änderung                  nach ca. 1–2 Min. online
```

- **Speisekarte und Öffnungszeiten** liegen in [`data/speisekarte.json`](../data/speisekarte.json) und [`data/oeffnungszeiten.json`](../data/oeffnungszeiten.json). Alle drei Entwürfe lesen beim Laden aus diesen Dateien (über `entwuerfe/dc-runtime.js`). Eine Änderung wirkt also überall.
- **Texte** (Überschriften, Absätze, Buttons) werden direkt in den HTML-Seiten ersetzt. Dabei sind nur sichtbare Texte erreichbar, keine Styles, Attribute oder Skripte. HTML im neuen Text wird abgelehnt.
- **Bilder und PDF** laden Mitarbeitende über einen Upload-Link hoch, den Claude erzeugt. Der Link ist 30 Minuten gültig und nur einmal nutzbar. Ein Bild in einem anderen Format (z. B. PNG statt JPG) bekommt eine neue Endung, und die Verweise in den Seiten werden angepasst.
- Jede Änderung ist ein eigener Commit mit dem Namen der Person. Der Verlauf ist im Chat abrufbar, und jede Änderung lässt sich dort rückgängig machen.

## Einrichten (einmalig, ca. 20 Minuten)

Du brauchst ein kostenloses Cloudflare-Konto und Node.js 20 oder neuer.

**1. GitHub-Token anlegen**
Auf <https://github.com/settings/personal-access-tokens/new> ein *Fine-grained token* erstellen:
- Repository access: *Only select repositories* → `kawentsmanns-cafe`
- Permissions → Repository: **Contents: Read and write**. Optional **Pages: Read**, dann meldet Claude, ob die neueste Änderung schon online ist.
- Ablaufdatum notieren. Danach ein neues Token anlegen und wie in Schritt 4 hinterlegen.

**2. Pakete installieren und bei Cloudflare anmelden** (im Ordner `connector/`)

```powershell
npm install
```

```powershell
npx wrangler login
```

**3. Speicher für Logins anlegen**

```powershell
npx wrangler kv namespace create OAUTH_KV
```

Die ausgegebene `id` in [`wrangler.jsonc`](wrangler.jsonc) bei `HIER_KV_ID_EINTRAGEN` eintragen.

**4. Geheimnisse hinterlegen** (werden abgefragt, nicht im Repo gespeichert)

```powershell
npx wrangler secret put GITHUB_TOKEN
```

```powershell
npx wrangler secret put TEAM_PASSWORT
```

Für `TEAM_PASSWORT` ein langes Passwort wählen und es dem Team auf sicherem Weg geben. Zum Wechseln den Befehl erneut ausführen. Bestehende Verbindungen in Claude bleiben dabei angemeldet, bis ihr Token abläuft (spätestens nach 90 Tagen ohne Nutzung).

**5. Veröffentlichen**

```powershell
npx wrangler deploy
```

Wrangler zeigt die Adresse an, z. B. `https://kawentsmann-redaktion.<konto>.workers.dev`. Diese Adresse in `wrangler.jsonc` bei `PUBLIC_URL` eintragen und `npx wrangler deploy` noch einmal ausführen.

**6. In Claude hinzufügen**
- **Team- oder Enterprise-Plan:** Ein Owner fügt in den Organisationseinstellungen unter *Connectors* einen eigenen Connector mit der Adresse `https://…workers.dev/mcp` hinzu. Danach steht er allen Mitgliedern zur Verfügung.
- **Pro/Max:** Jede Person fügt ihn selbst unter *Einstellungen → Connectors → Eigenen Connector hinzufügen* hinzu.

Beim ersten *Verbinden* öffnet sich die Anmeldeseite: Name und Teampasswort eingeben, fertig.

## Wenn die Website live geht

Liegt die fertige Seite später woanders im Repo (z. B. `index.html` statt `entwuerfe/entwurf-a/`), in `wrangler.jsonc` anpassen und neu veröffentlichen:
- `SEITEN`: welche Seiten Texte bearbeiten dürfen
- `BILDER_ORDNER`: Ordner mit den Bildern
- `SITE_URL`: öffentliche Adresse

Die Speisekarten-Daten und die PDF bleiben, wo sie sind.

## Testen

```powershell
npm test
```

Der Test startet ein nachgebautes GitHub mit einer Kopie der Website und den Connector lokal (`wrangler dev`). Dann meldet er sich an wie Claude, mit falschem und richtigem Passwort, und ruft alle 17 Werkzeuge auf. Er prüft auch Uploads, Formatwechsel und das Rückgängigmachen. Das echte Repository bleibt unberührt.

## Grenzen und Hinweise

- **Kostenloser Cloudflare-Tarif:** 100.000 Anfragen pro Tag, für ein Café weit mehr als genug. Scheitern sehr große Bild-Uploads mit einem Rechenzeit-Fehler, das Bild verkleinern (empfohlen sind ca. 1800 px und unter 1 MB) oder den Workers-Paid-Tarif nutzen (5 $/Monat).
- Bilder werden **nicht** automatisch verkleinert. Die Upload-Seite und Claude weisen auf zu große oder zu kleine Bilder hin.
- Ganze Abschnitte hinzufügen oder entfernen und neue Bildplätze anlegen geht über den Connector nicht. Das ist Designarbeit am Code.
- Die Speisekarten-PDF gestaltet das Team selbst. Sie wird nicht aus der Online-Speisekarte erzeugt, Claude erinnert bei Preisänderungen daran.
