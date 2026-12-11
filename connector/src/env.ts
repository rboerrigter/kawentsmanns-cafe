import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';

export interface Env {
  /** KV-Namespace für Logins, Tokens und Upload-Links. */
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;

  /** Geheimnisse (wrangler secret put …) */
  GITHUB_TOKEN: string;
  /** Teampasswort für die Anmeldung. Mehrere Passwörter mit Zeilenumbruch trennen. */
  TEAM_PASSWORT: string;

  /** Einstellungen (wrangler.jsonc → vars) */
  PUBLIC_URL: string;
  GITHUB_OWNER: string;
  GITHUB_REPO: string;
  GITHUB_BRANCH?: string;
  GITHUB_API?: string;
  COMMIT_EMAIL?: string;
  /** Öffentliche Adresse der Website, z. B. https://rboerrigter.github.io/kawentsmanns-cafe/ */
  SITE_URL: string;
  /** Seiten, deren Texte bearbeitet werden dürfen: Kurzname → Pfad im Repo. */
  SEITEN: Record<string, string>;
  BILDER_ORDNER: string;
  SPEISEKARTE_JSON: string;
  OEFFNUNGSZEITEN_JSON: string;
  SPEISEKARTE_PDF: string;
}

/** Wer gerade angemeldet ist (wird beim Login im Token gespeichert). */
export interface Props {
  name: string;
}
