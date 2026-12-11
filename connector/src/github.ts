import { Buffer } from 'node:buffer';
import type { Env } from './env';

export interface Change {
  path: string;
  /** Neuer Inhalt; fehlt er, wird die Datei gelöscht. */
  content?: string | Uint8Array;
}

export interface CommitResult {
  sha: string;
  url: string;
}

export class RepoError extends Error {}

/** Zugriff auf das Website-Repository über die GitHub-REST-API. */
export class Repo {
  constructor(private env: Env) {}

  private get base() {
    const api = (this.env.GITHUB_API || 'https://api.github.com').replace(/\/$/, '');
    return `${api}/repos/${this.env.GITHUB_OWNER}/${this.env.GITHUB_REPO}`;
  }
  get branch() {
    return this.env.GITHUB_BRANCH || 'main';
  }

  private async api(path: string, init: RequestInit & { accept?: string } = {}): Promise<Response> {
    const res = await fetch(this.base + path, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.env.GITHUB_TOKEN}`,
        Accept: init.accept || 'application/vnd.github+json',
        'User-Agent': 'kawentsmann-redaktion',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
    return res;
  }

  private async json<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await this.api(path, init);
    if (!res.ok) {
      const text = await res.text();
      throw new RepoError(`GitHub ${init.method || 'GET'} ${path}: ${res.status} ${text.slice(0, 300)}`);
    }
    return res.json() as Promise<T>;
  }

  /** SHA des neuesten Commits auf dem Branch. */
  async head(): Promise<string> {
    const ref = await this.json<{ object: { sha: string } }>(`/git/ref/heads/${encodeURIComponent(this.branch)}`);
    return ref.object.sha;
  }

  /** Datei als Bytes lesen (null, wenn es sie nicht gibt). */
  async readBytes(path: string, ref?: string): Promise<Uint8Array | null> {
    const res = await this.api(`/contents/${encodePath(path)}?ref=${encodeURIComponent(ref || this.branch)}`, {
      accept: 'application/vnd.github.raw+json',
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new RepoError(`GitHub GET ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async readText(path: string, ref?: string): Promise<string | null> {
    const bytes = await this.readBytes(path, ref);
    return bytes && new TextDecoder().decode(bytes);
  }

  async listDir(path: string, ref?: string): Promise<{ name: string; path: string; size: number; type: string }[]> {
    const res = await this.api(`/contents/${encodePath(path)}?ref=${encodeURIComponent(ref || this.branch)}`);
    if (res.status === 404) return [];
    if (!res.ok) throw new RepoError(`GitHub GET ${path}/: ${res.status}`);
    const list = (await res.json()) as any[];
    return Array.isArray(list) ? list.map(f => ({ name: f.name, path: f.path, size: f.size, type: f.type })) : [];
  }

  /** Mehrere Dateiänderungen als einen Commit auf `parent` schreiben. Wirft 'conflict', wenn der Branch inzwischen weiter ist. */
  async commit(parent: string, changes: Change[], message: string, author: string): Promise<CommitResult> {
    const base = await this.json<{ tree: { sha: string } }>(`/git/commits/${parent}`);
    const tree = [];
    for (const c of changes) {
      if (c.content === undefined) {
        tree.push({ path: c.path, mode: '100644', type: 'blob', sha: null });
        continue;
      }
      const bytes = typeof c.content === 'string' ? new TextEncoder().encode(c.content) : c.content;
      const blob = await this.json<{ sha: string }>(`/git/blobs`, {
        method: 'POST',
        body: JSON.stringify({ content: Buffer.from(bytes).toString('base64'), encoding: 'base64' }),
      });
      tree.push({ path: c.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    const newTree = await this.json<{ sha: string }>(`/git/trees`, {
      method: 'POST',
      body: JSON.stringify({ base_tree: base.tree.sha, tree }),
    });
    const commit = await this.json<{ sha: string; html_url: string }>(`/git/commits`, {
      method: 'POST',
      body: JSON.stringify({
        message,
        tree: newTree.sha,
        parents: [parent],
        author: { name: author, email: this.env.COMMIT_EMAIL || 'redaktion@kawentsmann.invalid', date: new Date().toISOString() },
      }),
    });
    const res = await this.api(`/git/refs/heads/${encodeURIComponent(this.branch)}`, {
      method: 'PATCH',
      body: JSON.stringify({ sha: commit.sha, force: false }),
    });
    if (res.status === 422 || res.status === 409) throw new RepoError('conflict');
    if (!res.ok) throw new RepoError(`GitHub PATCH ref: ${res.status} ${(await res.text()).slice(0, 300)}`);
    return { sha: commit.sha, url: commit.html_url };
  }

  /**
   * Lesen → ändern → schreiben, mit Wiederholung, falls jemand gleichzeitig etwas geändert hat.
   * `fn` bekommt den Commit, auf dem gelesen werden soll, und liefert die Änderungen.
   */
  async update<T>(
    fn: (ref: string) => Promise<{ changes: Change[]; message: string; result: T }>,
    author: string,
  ): Promise<T & { commit: CommitResult }> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const parent = await this.head();
      const { changes, message, result } = await fn(parent);
      try {
        const commit = await this.commit(parent, changes, message, author);
        return { ...result, commit };
      } catch (e) {
        if (e instanceof RepoError && e.message === 'conflict') continue;
        throw e;
      }
    }
    throw new RepoError('Die Website wurde gerade gleichzeitig von jemand anderem geändert. Bitte noch einmal versuchen.');
  }

  async log(count: number): Promise<{ sha: string; message: string; author: string; date: string }[]> {
    const list = await this.json<any[]>(`/commits?sha=${encodeURIComponent(this.branch)}&per_page=${count}`);
    return list.map(c => ({
      sha: c.sha,
      message: c.commit.message,
      author: c.commit.author?.name || '?',
      date: c.commit.author?.date || '',
    }));
  }

  async commitFiles(sha: string): Promise<{
    sha: string;
    message: string;
    parent: string | null;
    files: { filename: string; status: string; previous_filename?: string }[];
  }> {
    const c = await this.json<any>(`/commits/${encodeURIComponent(sha)}`);
    return {
      sha: c.sha,
      message: c.commit.message,
      parent: c.parents?.[0]?.sha || null,
      files: (c.files || []).map((f: any) => ({ filename: f.filename, status: f.status, previous_filename: f.previous_filename })),
    };
  }

  /** Letzter GitHub-Pages-Build, falls das Token ihn lesen darf. */
  async pagesBuild(): Promise<{ status: string; commit: string } | null> {
    try {
      const res = await this.api('/pages/builds/latest');
      if (!res.ok) return null;
      const b = (await res.json()) as any;
      return { status: b.status, commit: b.commit };
    } catch {
      return null;
    }
  }
}

function encodePath(path: string) {
  return path.split('/').map(encodeURIComponent).join('/');
}
