import { error } from '@sveltejs/kit';
import { getGitHubConfig } from '$lib/api/github.js';

const TTL_MS = 5 * 60 * 1000;
// Scripts and links opening a new tab keep working; same-origin access (cookies, /api) does not
const SANDBOX = 'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads';
/** @type {Map<string, { at: number, html: string }>} */
const cache = new Map();

/**
 * Serves a self-contained HTML page kept in a repository (a generated diagram page) as it is,
 * read through the GitHub contents API with the user's GitHub token, cached for 5 minutes per
 * user (a page one user's token could read is not handed to another). `?refresh` in the
 * request URL bypasses the cache.
 *
 * SECURITY: the page is written by whoever (or whatever agent) commits to that repository, and
 * it is served from this app's origin. The CSP `sandbox` (without allow-same-origin) runs it in
 * an opaque origin, so its scripts work but cannot use the session cookie or call /api.
 * @param {{ locals: App.Locals, url: URL }} event
 * @param {{ repo: string, ref: string, path: string }} source
 */
export async function serveRepoPage({ locals, url }, { repo, ref, path }) {
  const session = await locals.auth();
  const userId = session?.user?.email;
  const key = `${userId}|${repo}@${ref}:${path}`;
  let hit = cache.get(key);
  if (url.searchParams.has('refresh') || !hit || Date.now() - hit.at > TTL_MS) {
    const { token } = await getGitHubConfig(userId);
    const res = await fetch(
      `https://api.github.com/repos/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`,
      {
        headers: {
          Accept: 'application/vnd.github.raw',
          'User-Agent': 'appmixer-sanity-check',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        }
      }
    );
    if (res.ok) {
      hit = { at: Date.now(), html: await res.text() };
      cache.set(key, hit);
    } else if (!hit) {
      // A stale copy beats an error page; without one, say what failed
      error(
        res.status === 404 ? 404 : 502,
        `GitHub answered ${res.status} for ${path} at ${ref} (the token needs read access to ${repo})`
      );
    }
  }
  return new Response(hit.html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, max-age=60',
      'Content-Security-Policy': SANDBOX,
      'X-Content-Type-Options': 'nosniff'
    }
  });
}
