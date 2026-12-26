import { APPMIXER_USERNAME, APPMIXER_PASSWORD, APPMIXER_BASE_URL } from '$env/static/private';
import { getUserSettings, SETTING_KEYS } from '$lib/db/settings.js';

// Token cache keyed by user+config
const tokenCache = new Map();
const TOKEN_TTL = 55 * 60 * 1000; // 55 minutes

/** @param {string|undefined|null} url */
const normalizeUrl = (url) => (url || '').trim().toLowerCase().replace(/\/+$/, '');

/**
 * Whether a base URL + username pair is the env account — the only place the
 * env password may be sent.
 * @param {string} baseUrl
 * @param {string} username
 * @returns {boolean}
 */
export function isEnvAccount(baseUrl, username) {
  return (
    !!APPMIXER_BASE_URL &&
    !!APPMIXER_USERNAME &&
    normalizeUrl(baseUrl) === normalizeUrl(APPMIXER_BASE_URL) &&
    (username || '').trim().toLowerCase() === APPMIXER_USERNAME.trim().toLowerCase()
  );
}

/**
 * Get Appmixer configuration (from DB settings or env defaults).
 *
 * SECURITY: the env credentials are used as a whole. A user's own base URL
 * never borrows the env password — it would be POSTed to /user/auth of
 * whatever URL was typed in Settings — except when the URL and username are
 * the env ones.
 * @param {string} userId - User ID (email)
 * @returns {Promise<{baseUrl: string, username: string, password: string}>}
 */
export async function getAppmixerConfig(userId) {
  const settings = userId
    ? await getUserSettings(userId, [
        SETTING_KEYS.APPMIXER_BASE_URL,
        SETTING_KEYS.APPMIXER_USERNAME,
        SETTING_KEYS.APPMIXER_PASSWORD
      ])
    : {};

  const baseUrl = settings[SETTING_KEYS.APPMIXER_BASE_URL];
  if (!baseUrl) {
    return {
      baseUrl: APPMIXER_BASE_URL || '',
      username: APPMIXER_USERNAME || '',
      password: APPMIXER_PASSWORD || ''
    };
  }

  const username = settings[SETTING_KEYS.APPMIXER_USERNAME] || '';
  const password =
    settings[SETTING_KEYS.APPMIXER_PASSWORD] ||
    (isEnvAccount(baseUrl, username) ? APPMIXER_PASSWORD || '' : '');
  return { baseUrl, username, password };
}

/**
 * Normalized Appmixer instance URL of the caller's configuration — used as the
 * scope key for the e2e_flows cache and e2e_runs queue.
 * @param {string} userId - User ID (email), or null for env credentials (cron)
 * @returns {Promise<string>}
 */
export async function getInstanceUrl(userId) {
  const config = await getAppmixerConfig(userId);
  return (config.baseUrl || '').toLowerCase().replace(/\/+$/, '');
}

/**
 * Authenticate with Appmixer and get access token
 * Token is cached for 55 minutes per user
 * @param {string} userId - User ID (email)
 * @returns {Promise<string>}
 */
async function getAccessToken(userId) {
  return signIn(userId, await getAppmixerConfig(userId));
}

/**
 * Access token of a configuration, cached for 55 minutes per `userId` and configuration.
 * @param {string} userId - User ID (email), or the name of a connection that is no user's
 * @param {{baseUrl: string, username: string, password: string}} config
 * @returns {Promise<string>}
 */
async function signIn(userId, config) {
  const configKey = `${config.baseUrl}:${config.username}`;
  const cacheKey = `${userId}:${configKey}`;

  const cached = tokenCache.get(cacheKey);
  if (cached && Date.now() < cached.expiry) {
    return cached.token;
  }

  if (!config.baseUrl || !config.username || !config.password) {
    throw new Error('Appmixer credentials not configured');
  }

  const response = await fetch(`${config.baseUrl}/user/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: config.username,
      password: config.password
    })
  });

  if (!response.ok) {
    throw new Error(`Appmixer auth failed: ${response.status}`);
  }

  const data = await response.json();
  tokenCache.set(cacheKey, {
    token: data.token,
    expiry: Date.now() + TOKEN_TTL
  });

  return data.token;
}

/**
 * UI (Designer / Studio) URL of an Appmixer instance, derived from its API URL —
 * `https://api-<tenant>…` serves the UI at `https://<tenant>…`. Same rule the PRs
 * page uses for its Designer links.
 * @param {string} baseUrl - Appmixer API URL
 * @returns {string}
 */
export function appmixerUiUrl(baseUrl) {
  return (
    (baseUrl || '')
      .replace(/\/+$/, '')
      .replace('api-', '')
      // hard-coded exceptions
      .replace('api.clientio.', 'my.clientio.')
  );
}

/**
 * Everything a browser-side Appmixer SDK widget needs for the caller's configuration:
 * the API URL, the UI URL (which serves `/appmixer/package/appmixer.js`) and an access
 * token. The token is the server's cached one, so hand it only to pages behind the
 * app login.
 * @param {string} userId - User ID (email)
 * @returns {Promise<{baseUrl: string, uiUrl: string, token: string}>}
 */
export async function getAppmixerSession(userId) {
  return openAppmixerSession(userId, await getAppmixerConfig(userId));
}

/**
 * The same for a connection that is not a user's, e.g. the shared one of /ops.
 * @param {string} name - What the token is cached under
 * @param {{baseUrl: string, username: string, password: string}} config
 * @returns {Promise<{baseUrl: string, uiUrl: string, token: string}>}
 */
export async function openAppmixerSession(name, config) {
  const token = await signIn(name, config);
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  return { baseUrl, uiUrl: appmixerUiUrl(baseUrl), token };
}

/**
 * Find an integration-template category by name. The Automation Hub page uses it to
 * open on one category instead of every template shared on the instance.
 * @param {string} userId - User ID (email)
 * @param {string} name - Category name, e.g. "appmixer-sanity-hub"
 * @returns {Promise<{id: string, name: string}|null>}
 */
export async function findCategoryByName(userId, name) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const response = await fetch(`${config.baseUrl}/categories`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!response.ok) {
    throw new Error(`Failed to list categories: ${response.status}`);
  }

  const data = await response.json();
  const categories = Array.isArray(data) ? data : [];
  return categories.find((c) => c.name === name) || null;
}

/**
 * Integration templates in one category, each with the draft it was published from
 * (`originFlowId`) and its publish `revision`. The Automation Hub page links both into
 * the Designer and edits the draft in an embedded one.
 * @param {string} userId - User ID (email)
 * @param {string} categoryId - Category ID
 * @returns {Promise<Array<{flowId: string, name: string, originFlowId?: string, revision?: number}>>}
 */
export async function listCategoryTemplates(userId, categoryId) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const params = new URLSearchParams({
    projection: 'flowId,name,originFlowId,revision',
    limit: '500'
  });
  params.append('filter', 'type:integration-template');
  params.append('filter', `categories:${categoryId}`);
  const response = await fetch(`${config.baseUrl}/flows?${params}`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!response.ok) {
    throw new Error(`Failed to list templates: ${response.status}`);
  }

  const data = await response.json();
  return (Array.isArray(data) ? data : []).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Fetch all E2E test flows from Appmixer
 * @param {string} userId - User ID (email)
 * @returns {Promise<Array<{flowId: string, name: string}>>}
 */
export async function fetchE2EFlows(userId) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const response = await fetch(
    `${config.baseUrl}/flows?filter=customFields.category:E2E_test_flow&projection=name,flowId&limit=1000`,
    {
      headers: { Authorization: `Bearer ${token}` }
    }
  );

  if (!response.ok) {
    throw new Error(`Failed to fetch E2E flows: ${response.status}`);
  }

  return response.json();
}

/**
 * Fetch all E2E test flows from the instance with identity fields
 * (customFields.{category,connector,name} set by `appmixer e2e import`)
 * @param {string} userId - User ID (email)
 * @returns {Promise<Array<{flowId: string, name: string, stage: string, mtime: string, customFields: any}>>}
 */
export async function fetchE2EInstanceFlows(userId) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const response = await fetch(
    `${config.baseUrl}/flows?filter=customFields.category:E2E_test_flow&projection=name,flowId,stage,mtime,customFields&limit=1000`,
    {
      headers: { Authorization: `Bearer ${token}` }
    }
  );

  if (!response.ok) {
    throw new Error(`Failed to fetch E2E flows: ${response.status}`);
  }

  return response.json();
}

/**
 * Component maps of all E2E test flows in one request — `GET /flows/:id` is
 * rate-limited to a couple of requests per second, the list counts once.
 * @param {string} userId - User ID (email)
 * @returns {Promise<Map<string, Record<string, any>>>} flowId → flow component map
 */
export async function fetchE2EInstanceFlowComponents(userId) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const response = await fetch(
    `${config.baseUrl}/flows?filter=customFields.category:E2E_test_flow&projection=flowId,flow&limit=1000`,
    {
      headers: { Authorization: `Bearer ${token}` }
    }
  );

  if (!response.ok) {
    throw new Error(`Failed to fetch E2E flow components: ${response.status}`);
  }

  const flows = await response.json();
  return new Map(flows.map((/** @type {any} */ f) => [f.flowId, f.flow || {}]));
}

/**
 * List all data stores on the instance
 * @param {string} userId - User ID (email)
 * @returns {Promise<Array<{storeId: string, name: string}>>}
 */
export async function listStores(userId) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const response = await fetch(`${config.baseUrl}/stores`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!response.ok) {
    throw new Error(`Failed to list stores: ${response.status}`);
  }

  const data = await response.json();
  return Array.isArray(data) ? data : data?.stores || [];
}

// Store names used by the ProcessE2EResults component (same as appmixer CLI `e2e results`)
export const E2E_STORE_NAMES = {
  failed: 'E2E Failed Tests',
  succeeded: 'E2E Succeeded Tests'
};

/**
 * Find the global E2E result stores by their well-known names
 * @param {string} userId - User ID (email)
 * @returns {Promise<{failedStoreId: string|null, successStoreId: string|null}>}
 */
export async function getGlobalE2EResultStores(userId) {
  const stores = await listStores(userId);
  return {
    failedStoreId: stores.find((s) => s.name === E2E_STORE_NAMES.failed)?.storeId || null,
    successStoreId: stores.find((s) => s.name === E2E_STORE_NAMES.succeeded)?.storeId || null
  };
}

/**
 * Get E2E flows for a specific connector
 * @param {string} userId - User ID (email)
 * @param {string} connectorName - Full connector name (e.g., "appmixer.box")
 * @returns {Promise<Array<{flowId: string, name: string, url: string}>>}
 */
export async function getE2EFlowsForConnector(userId, connectorName) {
  const config = await getAppmixerConfig(userId);
  // Extract short name (e.g., "appmixer.box" -> "box")
  const shortName = connectorName.split('.').pop().toLowerCase();

  const flows = await fetchE2EFlows(userId);

  // Build designer URL by replacing api. with my.
  const designerUrl = config.baseUrl.replace('api', 'my');

  return flows
    .filter((flow) => flow.name?.toLowerCase().includes(shortName))
    .map((flow) => ({
      flowId: flow.flowId,
      name: flow.name,
      stage: flow.stage || 'stopped',
      url: `${designerUrl}/designer/${flow.flowId}`
    }));
}

/**
 * Check if Appmixer is configured
 * @param {string} userId - User ID (email)
 * @returns {Promise<boolean>}
 */
export async function isAppmixerConfigured(userId) {
  const config = await getAppmixerConfig(userId);
  return !!(config.baseUrl && config.username && config.password);
}

/** @type {Map<string, number>} baseUrl → epoch ms until which requests wait (after a 429) */
const rateLimitedUntil = new Map();

/**
 * Wait time of a 429 in ms: x-retry-in ("612.5ms" / "1.05s"), else retry-after (s)
 * @param {Headers} headers
 */
function parseRetryIn(headers) {
  const retryIn = headers.get('x-retry-in');
  const value = parseFloat(retryIn || '');
  if (retryIn && !Number.isNaN(value)) {
    return retryIn.endsWith('ms') ? value : retryIn.endsWith('s') ? value * 1000 : value;
  }
  return (parseFloat(headers.get('retry-after') || '') || 1) * 1000;
}

/**
 * Fetch a single flow by ID with full details
 * @param {string} userId - User ID (email)
 * @param {string} flowId
 * @returns {Promise<Object>}
 */
export async function fetchFlowById(userId, flowId) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const url = `${config.baseUrl}/flows/${flowId}?projection=-thumbnail,-stageChangeInfo,-started,-stopped`;

  // The instance rate-limits GET /flows/:id (a burst of ~30, then ~1.7 req/s;
  // 429 with x-retry-in "612ms" / "1.05s") — a scan fetches many flows from
  // parallel workers, so a 429 pauses every caller of the instance, and a call
  // keeps retrying for up to a minute.
  const deadline = Date.now() + 60000;
  let response;
  for (;;) {
    const pause = (rateLimitedUntil.get(config.baseUrl) || 0) - Date.now();
    if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
    response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (response.status !== 429 || Date.now() >= deadline) break;
    await response.body?.cancel();
    const until = Date.now() + Math.min(parseRetryIn(response.headers), 10000) + 50;
    if (until > (rateLimitedUntil.get(config.baseUrl) || 0)) {
      rateLimitedUntil.set(config.baseUrl, until);
    }
  }

  if (!response.ok) {
    throw new Error(`Failed to fetch flow ${flowId}: ${response.status}`);
  }

  return response.json();
}

/**
 * Extract E2E result store IDs from flow definition
 * @param {Object} flow
 * @returns {{failedStoreId: string|null, successStoreId: string|null}}
 */
export function getE2EResultStoreIds(flow) {
  if (!flow?.flow) {
    return { failedStoreId: null, successStoreId: null };
  }

  const processE2EComponent = Object.values(flow.flow).find(
    (item) => item.type === 'appmixer.utils.test.ProcessE2EResults'
  );

  const properties = processE2EComponent?.config?.properties;

  return {
    failedStoreId: properties?.failedStoreId || null,
    successStoreId: properties?.successStoreId || null
  };
}

/**
 * Fetch records from Appmixer data store
 * @param {string} userId - User ID (email)
 * @param {string} storeId
 * @param {{offset?: number, limit?: number, sort?: string}} options
 * @returns {Promise<Array<{key: string, value: string, updatedAt: string}>>}
 */
export async function fetchStoreRecords(userId, storeId, options = {}) {
  if (!storeId) {
    return [];
  }

  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);

  const params = new URLSearchParams({
    storeId,
    offset: String(options.offset ?? 0),
    limit: String(options.limit ?? 200),
    sort: options.sort ?? 'updatedAt:-1'
  });

  const response = await fetch(`${config.baseUrl}/store?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch store records for ${storeId}: ${response.status}`);
  }

  const data = await response.json();
  return Array.isArray(data) ? data : [];
}

// Server-only fields stripped before comparing/exporting a flow — same list the
// appmixer CLI uses when saving a flow to disk (`saveFlowToDisk` SERVER_FIELDS).
const SERVER_FIELDS = [
  'err',
  'flowId',
  'userId',
  'stage',
  'createdAt',
  'modifiedAt',
  'btime',
  'mtime',
  'thumbnail',
  'customFields',
  'description',
  'runtimeErrors',
  'stageChangeInfo',
  'started',
  'stopped',
  'sharedWith'
];

/**
 * Clean flow for EXPORT to a repo file — CLI `saveFlowToDisk` semantics: strip
 * server fields and result-store IDs, normalize the name to the E2E identity.
 * Flow-authored errorHandling and account IDs stay in the file (CLI parity);
 * the comparison ignores them anyway.
 * @param {any} flow
 * @param {string} [identityName]
 * @returns {any}
 */
export function cleanFlowForExport(flow, identityName) {
  const cleaned = JSON.parse(JSON.stringify(flow));

  for (const field of SERVER_FIELDS) {
    delete cleaned[field];
  }

  if (identityName) {
    cleaned.name = identityName;
  }

  for (const comp of Object.values(cleaned.flow || {})) {
    if (comp.type?.includes('ProcessE2EResults') && comp.config?.properties) {
      delete comp.config.properties.failedStoreId;
      delete comp.config.properties.successStoreId;
    }
  }

  return cleaned;
}

/**
 * Clean flow for COMPARISON - removes server-specific fields plus
 * everything the `e2e import` process legitimately injects per instance
 * (account IDs, fail-fast errorHandling, result-store IDs), so the comparison
 * reflects the flow LOGIC, not instance-specific bindings. Applied to BOTH the
 * server flow and the GitHub file before hashing/diffing.
 * Local files carry the flow's E2E identity as `name`, so pass `identityName`
 * (customFields.name) to normalize it.
 * @param {any} flow
 * @param {string} [identityName]
 * @returns {any}
 */
export function cleanFlowForComparison(flow, identityName) {
  const cleaned = JSON.parse(JSON.stringify(flow));

  for (const field of SERVER_FIELDS) {
    delete cleaned[field];
  }

  // Engine stamps a default flow type ("automation") on save
  delete cleaned.type;

  if (identityName) {
    cleaned.name = identityName;
  }

  for (const comp of Object.values(cleaned.flow || {})) {
    // Injected by upload/import to enforce fail-fast E2E semantics
    delete comp.errorHandling;
    // Engine stamps the resolved component version on save (changes with upgrades)
    delete comp.version;
    if (comp.config?.properties) {
      // Instance-specific: bound service account
      delete comp.config.properties.account;
      // Instance-specific: E2E result store bindings
      if (comp.type?.includes('ProcessE2EResults')) {
        delete comp.config.properties.failedStoreId;
        delete comp.config.properties.successStoreId;
      }
    }
  }

  return cleaned;
}

/**
 * Update a flow on Appmixer (replace its content)
 * @param {string} userId - User ID (email)
 * @param {string} flowId - Flow ID to update
 * @param {any} flowData - Flow content to set
 * @param {{forceUpdate?: boolean}} [options]
 * @returns {Promise<void>}
 */
export async function updateFlow(userId, flowId, flowData, options = {}) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const qs = options.forceUpdate ? '?forceUpdate=true' : '';
  const response = await fetch(`${config.baseUrl}/flows/${flowId}${qs}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(flowData)
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Failed to update flow ${flowId}: ${response.status} ${body.slice(0, 300)}`);
  }
}

/**
 * Create a flow on Appmixer
 * @param {string} userId - User ID (email)
 * @param {any} flowData
 * @returns {Promise<string>} - new flowId
 */
export async function createFlow(userId, flowData) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const response = await fetch(`${config.baseUrl}/flows`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(flowData)
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Failed to create flow: ${response.status} ${body.slice(0, 300)}`);
  }

  const data = await response.json();
  const flowId = data?.flowId || data?._id || data?.id;
  if (!flowId) {
    throw new Error('createFlow: no flowId in response');
  }
  return flowId;
}

/**
 * Create a data store
 * @param {string} userId - User ID (email)
 * @param {string} name
 * @returns {Promise<{storeId: string, name: string}>}
 */
export async function createStore(userId, name) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const response = await fetch(`${config.baseUrl}/stores`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ name })
  });

  if (!response.ok) {
    throw new Error(`Failed to create store "${name}": ${response.status}`);
  }

  return response.json();
}

/**
 * List service accounts of the authenticated user
 * @param {string} userId - User ID (email)
 * @returns {Promise<Array<any>>}
 */
export async function listAccounts(userId) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const response = await fetch(`${config.baseUrl}/accounts`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!response.ok) {
    throw new Error(`Failed to list accounts: ${response.status}`);
  }

  const data = await response.json();
  return Array.isArray(data) ? data : data?.accounts || [];
}

/**
 * Bind a service account to a flow component (auth grant)
 * @param {string} userId - User ID (email)
 * @param {string} componentId
 * @param {string} accountId
 * @returns {Promise<void>}
 */
export async function assignComponentAccount(userId, componentId, accountId) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const response = await fetch(`${config.baseUrl}/auth/component/${componentId}/${accountId}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!response.ok) {
    throw new Error(`Failed to assign account to component ${componentId}: ${response.status}`);
  }
}

/**
 * Delete a flow from Appmixer
 * @param {string} userId - User ID (email)
 * @param {string} flowId - Flow ID to delete
 * @returns {Promise<void>}
 */
export async function deleteFlow(userId, flowId) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const response = await fetch(`${config.baseUrl}/flows/${flowId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!response.ok) {
    throw new Error(`Failed to delete flow ${flowId}: ${response.status}`);
  }
}

/**
 * Start a flow
 * @param {string} userId - User ID (email)
 * @param {string} flowId - Flow ID to start
 * @returns {Promise<void>}
 */
export async function startFlow(userId, flowId) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const response = await fetch(`${config.baseUrl}/flows/${flowId}/coordinator`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ command: 'start' })
  });

  console.log(
    response.status,
    response.statusText,
    (await response.text()) || '(empty response body)'
  );
  if (!response.ok) {
    throw new Error(`Failed to start flow ${flowId}: ${response.status}`);
  }
}

/**
 * Stop a flow
 * @param {string} userId - User ID (email)
 * @param {string} flowId - Flow ID to stop
 * @returns {Promise<void>}
 */
export async function stopFlow(userId, flowId) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  const response = await fetch(`${config.baseUrl}/flows/${flowId}/coordinator`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ command: 'stop' })
  });

  if (!response.ok) {
    throw new Error(`Failed to stop flow ${flowId}: ${response.status}`);
  }
}

/**
 * Get Appmixer instance info (safe for client exposure)
 * @param {string} userId - User ID (email)
 * @returns {Promise<{baseUrl: string, username: string, hasEnvCredentials: boolean, hasCustomCredentials: boolean}>}
 */
export async function getAppmixerInfo(userId) {
  const config = await getAppmixerConfig(userId);
  const settings = userId
    ? await getUserSettings(userId, [
        SETTING_KEYS.APPMIXER_BASE_URL,
        SETTING_KEYS.APPMIXER_USERNAME,
        SETTING_KEYS.APPMIXER_PASSWORD
      ])
    : {};

  const hasEnvCredentials = !!(APPMIXER_BASE_URL && APPMIXER_USERNAME && APPMIXER_PASSWORD);
  const hasCustomCredentials = !!(
    settings[SETTING_KEYS.APPMIXER_BASE_URL] &&
    settings[SETTING_KEYS.APPMIXER_USERNAME] &&
    settings[SETTING_KEYS.APPMIXER_PASSWORD]
  );

  return {
    baseUrl: config.baseUrl,
    username: config.username,
    hasEnvCredentials,
    hasCustomCredentials
  };
}

/**
 * Authenticated request against the caller's Appmixer instance.
 * @param {string} userId - User ID (email)
 * @param {string} path - path with leading slash, query included
 * @param {RequestInit} [init]
 * @returns {Promise<Response>}
 */
async function appmixerFetch(userId, path, init = {}) {
  const config = await getAppmixerConfig(userId);
  const token = await getAccessToken(userId);
  return fetch(`${config.baseUrl.replace(/\/+$/, '')}${path}`, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` }
  });
}

/**
 * Message of a failed Appmixer response — the engine answers `{ message }` or plain text.
 * @param {Response} response
 * @returns {Promise<string>}
 */
async function appmixerErrorMessage(response) {
  const text = await response.text().catch(() => '');
  try {
    const body = JSON.parse(text);
    return body?.message || body?.error || text || `HTTP ${response.status}`;
  } catch {
    return text || `HTTP ${response.status}`;
  }
}

/**
 * Component manifests of the given selectors ("appmixer.google.drive" = every component
 * of that module). The manifests carry `auth: { service, scope }`.
 * @param {string} userId - User ID (email)
 * @param {Array<string>} selectors - dot-separated module or component types
 * @returns {Promise<Array<any>>}
 */
export async function fetchComponentManifests(userId, selectors) {
  // Chunked to keep the query string well below URL length limits, and fetched in
  // parallel — the manifests are megabytes in total.
  const chunks = [];
  for (let i = 0; i < selectors.length; i += 15) chunks.push(selectors.slice(i, i + 15));

  const parts = await Promise.all(
    chunks.map(async (chunk) => {
      const params = new URLSearchParams({ manifest: 'yes' });
      for (const selector of chunk) params.append('selectors[]', selector);
      const response = await appmixerFetch(userId, `/components?${params}`);
      if (!response.ok) {
        throw new Error(`Failed to fetch components: ${await appmixerErrorMessage(response)}`);
      }
      const data = await response.json();
      return Array.isArray(data) ? data : Object.values(data || {});
    })
  );
  return parts.flat();
}

/**
 * Accounts of the user that are valid for an auth type — the engine aggregates the
 * scopes of every component under the type ("appmixer.google.drive") and answers only
 * the accounts whose token is valid and covers all of them.
 * @param {string} userId - User ID (email)
 * @param {string} authType - dot-separated module type
 * @returns {Promise<Array<{accountId: string, name?: string, displayName?: string}>>}
 */
export async function getValidAccountsForAuthType(userId, authType) {
  const response = await appmixerFetch(userId, `/auth/${encodeURIComponent(authType)}`);
  if (!response.ok) {
    throw new Error(await appmixerErrorMessage(response));
  }
  const data = await response.json();
  return Object.entries(data?.auth?.accounts || {}).map(([accountId, a]) => ({
    accountId,
    name: /** @type {any} */ (a)?.name,
    displayName: /** @type {any} */ (a)?.displayName
  }));
}

/**
 * Auth mechanism of a service ("oauth2", "apiKey", "pwd", …).
 * @param {string} userId - User ID (email)
 * @param {string} service - colon-separated service name, e.g. "appmixer:google"
 * @returns {Promise<string|null>}
 */
export async function getServiceAuthType(userId, service) {
  const response = await appmixerFetch(userId, `/auth/${encodeURIComponent(service)}/type`);
  if (!response.ok) return null;
  const data = await response.json().catch(() => null);
  return data?.type || null;
}

/**
 * Start connecting an account: a ticket plus the URL the user has to open — the
 * vendor's consent screen for OAuth, the instance's own form for key/password
 * services. The redirect goes back to the instance, which creates the account.
 * @param {string} userId - User ID (email)
 * @param {string} authType - dot-separated module type; decides the service and scopes
 * @returns {Promise<{ticket: string, authUrl: string}>}
 */
export async function startAccountAuth(userId, authType) {
  const ticketResponse = await appmixerFetch(userId, '/auth/ticket', { method: 'POST' });
  if (!ticketResponse.ok) {
    throw new Error(`Failed to create auth ticket: ${await appmixerErrorMessage(ticketResponse)}`);
  }
  const { ticket } = await ticketResponse.json();

  const urlResponse = await appmixerFetch(
    userId,
    `/auth/${encodeURIComponent(authType)}/auth-url/${encodeURIComponent(ticket)}`
  );
  if (!urlResponse.ok) {
    throw new Error(await appmixerErrorMessage(urlResponse));
  }
  // The engine answers the bare URL, as text or as a JSON string depending on version
  const raw = (await urlResponse.text()).trim();
  let authUrl = raw;
  try {
    const parsed = JSON.parse(raw);
    authUrl = typeof parsed === 'string' ? parsed : parsed?.authUrl || parsed?.url || raw;
  } catch {
    // plain text
  }
  if (!/^https?:\/\//i.test(authUrl)) {
    throw new Error('The instance did not return an auth URL');
  }
  return { ticket, authUrl };
}

/**
 * State of an auth ticket. Unknown/expired tickets answer `null`.
 * @param {string} userId - User ID (email)
 * @param {string} ticket
 * @returns {Promise<{finished: boolean, error: string|null, accountId: string|null}|null>}
 */
export async function getAccountAuthStatus(userId, ticket) {
  const response = await appmixerFetch(userId, `/auth/status/${encodeURIComponent(ticket)}`);
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(await appmixerErrorMessage(response));
  }
  const data = await response.json();
  return {
    finished: !!data?.finished,
    error: data?.error || null,
    accountId: data?.accountId ? String(data.accountId) : null
  };
}
