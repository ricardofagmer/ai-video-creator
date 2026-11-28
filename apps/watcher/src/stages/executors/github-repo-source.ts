/**
 * A github.com repository link read through GitHub's public REST API instead of the page: the
 * repository page is mostly navigation, and a private repository answers a 404 page that reads
 * like content. Only `api.github.com` is called, with no credential, so only public repositories
 * resolve (https://docs.github.com/en/rest/repos/repos#get-a-repository and
 * https://docs.github.com/en/rest/repos/contents#get-a-repository-readme, read 2026-11-27).
 */
const API_ORIGIN = 'https://api.github.com';
const API_VERSION = '2022-11-28';
/** A README far above this is not the project description the video needs. */
const MAX_README_BYTES = 2 * 1024 * 1024;
const MAX_REPOSITORY_BYTES = 256 * 1024;
const DESCRIPTION_MAX_CHARS = 350;
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPOSITORY_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
/** First path segments on github.com that are site pages, not repository owners. */
const RESERVED_OWNERS = new Set([
  'about', 'apps', 'collections', 'contact', 'customer-stories', 'enterprise', 'events', 'explore', 'features', 'login',
  'marketplace', 'new', 'notifications', 'orgs', 'organizations', 'pricing', 'pulls', 'issues', 'search', 'security',
  'settings', 'signup', 'site', 'sponsors', 'team', 'topics', 'trending', 'users',
]);

export interface GithubRepository {
  owner: string;
  name: string;
}

export type GithubReadOutcome =
  | { status: 'ok'; title: string; text: string; truncated: boolean }
  /** 404: private, renamed away or never existed. A person gives a public source. */
  | { status: 'missing' }
  /** Rate limit, outage or network: the caller reads the page itself instead. */
  | { status: 'unavailable' };

/** The repository a `https://github.com/<owner>/<repo>[/...]` link names, else null. */
export function githubRepositoryOf(sourceUrl: string): GithubRepository | null {
  let url: URL;
  try {
    url = new URL(sourceUrl);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || (host !== 'github.com' && host !== 'www.github.com')) return null;
  const [owner, rawName] = url.pathname.split('/').filter((segment) => segment.length > 0);
  if (owner === undefined || rawName === undefined || RESERVED_OWNERS.has(owner.toLowerCase())) return null;
  const name = rawName.endsWith('.git') ? rawName.slice(0, -'.git'.length) : rawName;
  if (!OWNER_PATTERN.test(owner) || !REPOSITORY_PATTERN.test(name) || name === '.' || name === '..') return null;
  return { owner, name };
}

export function repositoryLabel(repository: GithubRepository): string {
  return `${repository.owner}/${repository.name}`;
}

/**
 * The repository's description and README as one text, cut at `maxChars`. Two GETs, no
 * credential, no redirects followed; error bodies are discarded unread.
 */
export async function readGithubRepository(
  repository: GithubRepository,
  options: { maxChars: number; signal: AbortSignal },
): Promise<GithubReadOutcome> {
  const path = `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`;
  const details = await getText(path, { accept: 'application/vnd.github+json', maxBytes: MAX_REPOSITORY_BYTES, signal: options.signal });
  if (details.status !== 'ok') return details;
  const readme = await getText(`${path}/readme`, { accept: 'application/vnd.github.raw+json', maxBytes: MAX_README_BYTES, signal: options.signal });
  // A public repository without a README answers 404 here; its description still says something.
  const readmeText = readme.status === 'ok' ? readme.text : '';
  if (readme.status === 'unavailable') return readme;
  const description = descriptionOf(details.text);
  const text = [description, readmeText].filter((part) => part.length > 0).join('\n\n');
  if (text.trim().length === 0) return { status: 'missing' };
  return {
    status: 'ok',
    title: repositoryLabel(repository).slice(0, 500),
    text: text.slice(0, options.maxChars),
    truncated: text.length > options.maxChars,
  };
}

type TextResponse = { status: 'ok'; text: string } | { status: 'missing' } | { status: 'unavailable' };

async function getText(path: string, request: { accept: string; maxBytes: number; signal: AbortSignal }): Promise<TextResponse> {
  const { accept, maxBytes, signal } = request;
  let response: Response;
  try {
    response = await fetch(`${API_ORIGIN}${path}`, {
      headers: { accept, 'x-github-api-version': API_VERSION, 'user-agent': 'video-studio' },
      signal,
      redirect: 'error',
    });
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error) return { status: 'unavailable' };
    throw error;
  }
  if (!response.ok) {
    await response.body?.cancel();
    return response.status === 404 ? { status: 'missing' } : { status: 'unavailable' };
  }
  const declared = Number.parseInt(response.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    return { status: 'unavailable' };
  }
  const bytes = await readBounded(response, maxBytes);
  if (bytes === null) return { status: 'unavailable' };
  return { status: 'ok', text: new TextDecoder('utf-8').decode(bytes) };
}

/** The body, or null once it passes `maxBytes` (the rest is cancelled, not read). */
async function readBounded(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (reader === undefined) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** The repository's one-line description; anything that is not a JSON object gives none. */
function descriptionOf(body: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return '';
  }
  if (typeof parsed !== 'object' || parsed === null || !('description' in parsed)) return '';
  const { description } = parsed;
  return typeof description === 'string' ? description.replace(/\s+/g, ' ').trim().slice(0, DESCRIPTION_MAX_CHARS) : '';
}
