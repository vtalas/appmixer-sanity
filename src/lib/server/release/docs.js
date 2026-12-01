/**
 * Connector documentation on docs.appmixer.com (the "Connector configuration"
 * space) — does a connector have a published page? An indicator on /releases,
 * never a gate.
 *
 * Published = merged: the space is synced by GitBook from the
 * `app-registrations` branch of Appmixer-ai/appmixer-docs-gitbook, so a page
 * appears in the sitemap once its PR is merged (a file merged without a
 * SUMMARY.md entry is not published and does not count). The sitemap is the
 * only machine-readable listing GitBook offers (no JSON).
 *
 * Connectors without a page are checked against the open docs PRs into that
 * branch, so a written-but-unmerged guide shows as such.
 */
import { env } from '$env/dynamic/private';

const DEFAULT_SITEMAP = 'https://docs.appmixer.com/connector-configuration/sitemap-pages.xml';

/**
 * Directory names whose page is named differently. Keys are connector names
 * (directories under src/appmixer/), values sitemap slugs.
 */
const ALIASES = {
  'ai/foundry': 'azure-ai-foundry',
  'ai/mcptools': 'mcp-gateway',
  'google/spreadsheets': 'google/sheets',
  'microsoft/dynamics': 'microsoft-dynamics-365-crm'
};

/** @returns {{sitemap: string, base: string, repo: string, branch: string, dir: string}} */
export function getDocsConfig() {
  const sitemap = env.RELEASE_DOCS_SITEMAP || DEFAULT_SITEMAP;
  return {
    sitemap,
    // page URLs are <base>/<slug>
    base: sitemap.replace(/\/[^/]*$/, ''),
    repo: env.RELEASE_DOCS_REPO || 'Appmixer-ai/appmixer-docs-gitbook',
    branch: env.RELEASE_DOCS_BRANCH || 'app-registrations',
    dir: 'app-registrations'
  };
}

/**
 * Page slugs from a sitemap, relative to `base` (the space root itself, "",
 * is left out).
 * @param {string} xml
 * @param {string} base
 * @returns {string[]}
 */
export function parseSitemap(xml, base) {
  const prefix = base.replace(/\/$/, '') + '/';
  const slugs = [];
  for (const match of xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) {
    const loc = match[1].replace(/&amp;/g, '&');
    if (!loc.startsWith(prefix)) continue;
    const slug = loc.slice(prefix.length).replace(/\/$/, '').toLowerCase();
    if (slug) slugs.push(slug);
  }
  return slugs;
}

/** "linkedinPages", "linkedin-pages" and "linkedin_pages" are the same page */
const normalize = (value) => value.toLowerCase().replace(/[^a-z0-9/]/g, '');

/**
 * The docs page of a connector, or null.
 * - `page` — its own page: an alias, the same path (`google/drive`), the same
 *   path ignoring case and separators (`linkedinPages` → `linkedin-pages`,
 *   `zendesk/tickets` → `zendesk-tickets`), or — for a nested connector — its
 *   own name at the top level (`ai/claude` → `claude`).
 * - `namespace` — only its vendor's page, which covers the whole namespace
 *   (`microsoft/teams` → `microsoft`, `zoho/crm` → `zoho`). Only with
 *   `{namespace: true}`.
 * @param {string} name - connector directory under src/appmixer/
 * @param {Iterable<string>} slugs
 * @param {{namespace?: boolean}} [options]
 * @returns {{slug: string, match: 'page' | 'namespace'} | null}
 */
export function matchDocPage(name, slugs, { namespace = true } = {}) {
  const all = new Set(slugs);
  const byNormalized = new Map();
  for (const slug of all) {
    if (!byNormalized.has(normalize(slug))) byNormalized.set(normalize(slug), slug);
  }
  const lower = name.toLowerCase();
  const parts = lower.split('/');
  const candidates = [
    ALIASES[name],
    lower,
    byNormalized.get(normalize(lower)),
    byNormalized.get(normalize(lower.replace(/\//g, '-'))),
    parts.length > 1 ? byNormalized.get(normalize(parts.at(-1))) : undefined
  ];
  for (const candidate of candidates) {
    if (candidate && all.has(candidate)) return { slug: candidate, match: 'page' };
  }
  if (namespace && parts.length > 1) {
    for (let i = parts.length - 1; i > 0; i--) {
      const parent = parts.slice(0, i).join('/');
      const slug = all.has(parent) ? parent : byNormalized.get(normalize(parent));
      if (slug) return { slug, match: 'namespace' };
    }
  }
  return null;
}

/**
 * Slug a docs file would be published under: `app-registrations/aws/README.md`
 * → `aws`, `app-registrations/cloudflareWAF.md` → `cloudflarewaf`.
 * @param {string} path
 * @param {string} dir
 * @returns {string | null}
 */
export function slugOfDocsFile(path, dir) {
  if (!path.startsWith(dir + '/') || !path.endsWith('.md')) return null;
  const slug = path
    .slice(dir.length + 1, -'.md'.length)
    .replace(/(^|\/)README$/i, '')
    .toLowerCase();
  return slug || null;
}

// PR file lists by "<number>@<head sha>" — a push changes the sha
const prFilesCache = new Map();

/**
 * Open docs PRs into the docs branch with the page slugs they touch.
 * @param {(path: string) => Promise<any>} get - GitHub REST GET
 * @param {ReturnType<typeof getDocsConfig>} config
 * @returns {Promise<{number: number, url: string, title: string, slugs: string[]}[]>}
 */
async function openDocsPrs(get, config) {
  const prs = await get(
    `/repos/${config.repo}/pulls?state=open&base=${encodeURIComponent(config.branch)}&per_page=100`
  );
  return Promise.all(
    prs.map(async (pr) => {
      const key = `${pr.number}@${pr.head?.sha}`;
      let slugs = prFilesCache.get(key);
      if (!slugs) {
        const files = await get(`/repos/${config.repo}/pulls/${pr.number}/files?per_page=100`);
        slugs = files
          .filter((file) => file.status !== 'removed')
          .map((file) => slugOfDocsFile(file.filename, config.dir))
          .filter(Boolean);
        prFilesCache.set(key, slugs);
      }
      return { number: pr.number, url: pr.html_url, title: pr.title, slugs };
    })
  );
}

/**
 * Docs state of every connector. Never rejects: a failed sitemap comes back as
 * `error` (no states at all), failed PR lookups as `prError` (published pages
 * are still known).
 * @param {{
 *   names: string[],
 *   get: (path: string) => Promise<any>,
 *   fetchText?: (url: string) => Promise<string>
 * }} options - `get` is a GitHub REST GET (the docs repo is private)
 * @returns {Promise<{
 *   connectors: Record<string, {state: 'published' | 'namespace' | 'pr' | 'missing', url?: string, slug?: string, prs?: {number: number, url: string, title: string}[]}>,
 *   error: string | null,
 *   prError: string | null,
 *   sitemap: string,
 *   repo: string,
 *   branch: string
 * }>}
 */
export async function loadDocs({ names, get, fetchText = fetchSitemap }) {
  const config = getDocsConfig();
  const result = {
    connectors: {},
    error: null,
    prError: null,
    sitemap: config.sitemap,
    repo: config.repo,
    branch: config.branch
  };

  let slugs;
  try {
    slugs = parseSitemap(await fetchText(config.sitemap), config.base);
    if (slugs.length === 0) throw new Error('the sitemap lists no pages');
  } catch (e) {
    console.error('Docs sitemap failed:', e);
    result.error = `Docs sitemap ${config.sitemap}: ${/** @type {any} */ (e)?.message || e}`;
    return result;
  }

  for (const name of names) {
    const page = matchDocPage(name, slugs);
    result.connectors[name] = page
      ? {
          state: page.match === 'page' ? 'published' : 'namespace',
          slug: page.slug,
          url: `${config.base}/${page.slug}`
        }
      : { state: 'missing' };
  }

  const missing = names.filter((name) => result.connectors[name].state === 'missing');
  if (missing.length === 0) return result;
  try {
    const prs = await openDocsPrs(get, config);
    for (const name of missing) {
      // a PR touching only the vendor page doesn't document a module
      const found = prs.filter((pr) => matchDocPage(name, pr.slugs, { namespace: false }));
      if (found.length > 0) {
        result.connectors[name] = {
          state: 'pr',
          prs: found.map(({ number, url, title }) => ({ number, url, title }))
        };
      }
    }
  } catch (e) {
    console.error('Docs PRs failed:', e);
    result.prError = /** @type {any} */ (e)?.message || 'Docs PR lookup failed';
  }
  return result;
}

/** @param {string} url */
async function fetchSitemap(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'appmixer-sanity-check' },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}
