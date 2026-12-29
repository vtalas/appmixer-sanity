/**
 * The Appmixer instance the automations run on, as /ops reads it: one connection for every
 * viewer, and the request helpers that keep to the instance's limits.
 */

import { env } from '$env/dynamic/private';
import { getAppmixerSession, openAppmixerSession } from '$lib/api/appmixer.js';

/** `customFields.category` of the flows /ops lists: our own automations. */
export const OPS_CATEGORY = 'ops_automation';
/** Flows anyone signed in may read through the shared connection: ours, and the E2E tests the
 * pipeline's Testing report links to. */
const SHARED_CATEGORIES = [OPS_CATEGORY, 'E2E_test_flow'];

/** @param {unknown} err */
export const message = (err) => (err instanceof Error ? err.message : String(err));

/**
 * Session of the shared connection (`OPS_APPMIXER_BASE_URL`, `_USERNAME`, `_PASSWORD`), or null
 * when it is not configured. The three are used as a whole: nothing of a viewer's settings mixes
 * in, so the password goes to no other instance.
 * @returns {Promise<{ baseUrl: string, uiUrl: string, token: string } | null>}
 */
async function sharedSession() {
  const baseUrl = (env.OPS_APPMIXER_BASE_URL || '').replace(/\/+$/, '');
  const username = env.OPS_APPMIXER_USERNAME || '';
  const password = env.OPS_APPMIXER_PASSWORD || '';
  if (!baseUrl && !username && !password) return null;
  if (!baseUrl || !username || !password) {
    throw new Error(
      'OPS_APPMIXER_BASE_URL, OPS_APPMIXER_USERNAME and OPS_APPMIXER_PASSWORD must be set together'
    );
  }
  return openAppmixerSession('#ops', { baseUrl, username, password });
}

/**
 * The instance the automations run on: the shared connection, else the viewer's own settings.
 * @param {string} userId - caller's email, or '' for the env configuration
 */
export async function getOpsSession(userId) {
  const shared = await sharedSession();
  if (shared) return shared;
  try {
    return await getAppmixerSession(userId);
  } catch (err) {
    if (!/credentials not configured/.test(message(err))) throw err;
    throw new Error(
      'No connection to the instance the automations run on: set OPS_APPMIXER_BASE_URL, OPS_APPMIXER_USERNAME and OPS_APPMIXER_PASSWORD on the server, or your own Appmixer password in Settings.'
    );
  }
}

/**
 * The session to read one flow with. The shared account can read other people's flows, so it is
 * used only for the flows meant to be seen here; any other flow takes the viewer's own account.
 * @param {string} userId - caller's email
 * @param {string} flowId
 */
export async function getFlowSession(userId, flowId) {
  const shared = await sharedSession();
  if (shared) {
    const flow = await appmixerGet(shared.baseUrl, shared.token, `/flows/${flowId}`, {
      projection: 'flowId,customFields'
    }).catch((err) => {
      if (/HTTP (401|403|404)$/.test(message(err))) return null;
      throw err;
    });
    if (SHARED_CATEGORIES.includes(flow?.customFields?.category)) return shared;
  }
  return getAppmixerSession(userId);
}

// The engine serves at most 4 log searches of one user at a time and answers the fifth with
// 429 "max connections reached: 4". /ops keeps to 3, so a run tree opened meanwhile still gets
// through, and waits a little and asks again when another client took the slots.
const LOG_SEARCHES = 3;
const LOG_RETRY_MS = [500, 1500, 3000];
let logSearches = 0;
/** @type {(() => void)[]} */
const logQueue = [];

/**
 * Runs a log search once fewer than LOG_SEARCHES are under way.
 * @template T
 * @param {() => Promise<T>} search
 * @returns {Promise<T>}
 */
async function inLogSlot(search) {
  if (logSearches >= LOG_SEARCHES)
    await new Promise((resolve) => logQueue.push(() => resolve(undefined)));
  logSearches += 1;
  try {
    return await search();
  } finally {
    logSearches -= 1;
    logQueue.shift()?.();
  }
}

/**
 * @param {string} baseUrl
 * @param {string} token
 * @param {string} path
 * @param {Record<string, string | string[]>} [params]
 * @param {object} [body]
 */
export async function appmixerGet(baseUrl, token, path, params = {}, body = undefined) {
  if (path !== '/logs') return appmixerFetch(baseUrl, token, path, params, body);
  return inLogSlot(async () => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await appmixerFetch(baseUrl, token, path, params, body);
      } catch (err) {
        if (!/HTTP 429$/.test(message(err)) || attempt >= LOG_RETRY_MS.length) throw err;
        await new Promise((resolve) => setTimeout(resolve, LOG_RETRY_MS[attempt]));
      }
    }
  });
}

/**
 * @param {string} baseUrl
 * @param {string} token
 * @param {string} path
 * @param {Record<string, string | string[]>} params
 * @param {object} [body]
 */
async function appmixerFetch(baseUrl, token, path, params, body) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of Array.isArray(value) ? value : [value]) search.append(key, v);
  }
  const response = await fetch(`${baseUrl}${path}?${search}`, {
    // A body makes it a POST: the log search takes its aggregations only that way
    ...(body
      ? {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        }
      : { headers: { Authorization: `Bearer ${token}` } })
  });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

/** First line of an error stack stored as a JSON string. */
/**
 * An error message as text. A GraphQL call fails with a list of errors as its message, each
 * with a message of its own.
 * @param {unknown} message
 * @returns {string}
 */
function text(message) {
  if (Array.isArray(message)) return message.map(text).join('; ');
  if (message && typeof message === 'object') {
    const { message: inner } = /** @type {any} */ (message);
    return inner ? text(inner) : JSON.stringify(message);
  }
  return String(message);
}

export function firstLine(/** @type {unknown} */ err) {
  if (!err) return '';
  try {
    const parsed = typeof err === 'string' ? JSON.parse(err) : err;
    return text(parsed.message || parsed.stack || '').split('\n')[0];
  } catch {
    return String(err).split('\n')[0];
  }
}

/**
 * Masks credentials in log text. Appmixer logs messages verbatim, so an HTTP component's
 * input carries its Authorization header (the OpenClaw hook token, for one). Keys may sit
 * in escaped JSON strings nested in the payload, hence the optional backslashes.
 * @param {string} text
 */
export function redact(text) {
  return text
    .replace(/(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***')
    .replace(
      /(\\*"[\w-]*(?:authorization|token|secret|password|passwd|api[-_]?key|cookie)[\w-]*\\*"\s*:\s*\\*")[^"\\]+/gi,
      '$1***'
    )
    .replace(/([?&](?:access_token|token|api_?key|key|secret|signature)=)[^&\s"\\]+/gi, '$1***');
}

/**
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<{ data: T | null, error: string | null }>}
 */
export async function settle(fn) {
  try {
    return { data: await fn(), error: null };
  } catch (err) {
    return { data: null, error: message(err) };
  }
}
