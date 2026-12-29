/**
 * What two of the automations have to show for themselves, beyond their runs: the candidates of
 * Connector research (/ops/research) and the queue of Connector completeness (/ops/completeness).
 * Both are read from the Data Store the flows keep.
 */

import { getGitHubConfig } from '$lib/api/github.js';
import { appmixerGet, getOpsSession, message } from './appmixer.js';

/** Data Store "Connector research" of the Connector research flow (appmixer-components #3022) */
const RESEARCH_STORE_ID = '6af2e01aebd4d452e1825df9';
/** Issues the flow files per weekend; candidates ranked below are substitutes */
const RESEARCH_BATCH_SIZE = 5;

/**
 * The weekend batches of the Connector research flow, read from its Data Store with one listing:
 * every ranking still kept (`queue:<batch>:<rank>` records, newest = `batch`, older = `history`)
 * with each candidate's state, what the research of each batch cost (`run:` records) and how
 * the daily signal collection stands (`sig:<date>` records). `dry` reads the copies a dry test flow keeps behind the key prefix
 * `dry:` instead.
 * @param {string} userId - caller's email
 * @param {boolean} [dry]
 */
export async function collectConnectorResearch(userId, dry = false) {
  const { baseUrl, token } = await getOpsSession(userId);
  /** @type {any[]} */
  const records = [];
  try {
    for (let offset = 0; offset < 2000; offset += 100) {
      const page = await appmixerGet(baseUrl, token, '/store', {
        storeId: RESEARCH_STORE_ID,
        limit: '100',
        offset: String(offset)
      });
      if (!Array.isArray(page)) break;
      records.push(...page);
      if (page.length < 100) break;
    }
  } catch (err) {
    const status = /HTTP (\d+)/.exec(message(err))?.[1];
    throw new Error(
      status === '401' || status === '403' || status === '404'
        ? `The Data Store "Connector research" (${RESEARCH_STORE_ID}) is not readable with the Appmixer account of /ops on ${baseUrl} (HTTP ${status}). It belongs to the owner of the Connector research flow.`
        : message(err)
    );
  }
  const prefix = dry ? 'dry:' : '';
  /** @type {any[]} */
  const queue = [];
  /** @type {any[]} */
  const runs = [];
  /** @type {any[]} */
  const days = [];
  for (const record of records) {
    const key = String(record?.key || '');
    if (!key.startsWith(prefix) || (!dry && key.startsWith('dry:'))) continue;
    const kind = key.slice(prefix.length).split(':')[0];
    if (kind !== 'queue' && kind !== 'run' && kind !== 'sig') continue;
    let value = record.value;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch {
        continue;
      }
    }
    if (!value || typeof value !== 'object') continue;
    if (kind === 'queue' && value.batch) queue.push(value);
    if (kind === 'run' && value.at) runs.push(value);
    if (kind === 'sig' && value.at) days.push({ ...value, day: key.slice(prefix.length + 4) });
  }
  const link = (/** @type {unknown} */ url) =>
    /^https?:\/\//.test(String(url || '')) ? String(url) : '';
  /** @type {Map<string, any[]>} */
  const byBatch = new Map();
  for (const q of queue) {
    const id = String(q.batch);
    if (!byBatch.has(id)) byBatch.set(id, []);
    byBatch.get(id)?.push(q);
  }
  // Newest first; a run record without its batch belongs to the ranking it followed
  const batchIds = [...byBatch.keys()].sort().reverse();
  const rankedAtOf = (/** @type {any[]} */ items) =>
    items
      .map((q) => q.rankedAt)
      .filter(Boolean)
      .sort()[0] || '';
  const starts = batchIds.map((id) => rankedAtOf(byBatch.get(id) || []));
  const batches = batchIds.map((id, i) => {
    const items = (byBatch.get(id) || []).sort((a, b) => (a.rank || 0) - (b.rank || 0));
    const rankedAt = starts[i];
    const until = i > 0 ? starts[i - 1] : '';
    const cost = runs
      .filter((r) =>
        r.batch ? r.batch === id : rankedAt && r.at >= rankedAt && (!until || r.at < until)
      )
      .reduce((sum, r) => sum + (Number(r.cost) || 0), 0);
    const filed = items.filter((q) => q.status === 'filed').length;
    return {
      id,
      rankedAt,
      filed,
      rejected: items.filter((q) => q.status === 'rejected').length,
      // Once the batch has its issues, the candidates left are unused substitutes, not waiting
      pending:
        filed >= RESEARCH_BATCH_SIZE
          ? 0
          : items.filter((q) => (q.status || 'pending') === 'pending').length,
      cost: Math.round(cost * 100) / 100,
      candidates: items.map((q) => ({
        rank: q.rank,
        reserve: !!q.reserve,
        status: q.status || 'pending',
        name: String(q.name || ''),
        category: String(q.category || ''),
        auth: String(q.auth || ''),
        website: link(q.website),
        apiDocsUrl: link(q.apiDocsUrl),
        whatItDoes: String(q.whatItDoes || ''),
        whyNow: String(q.whyNow || ''),
        account: String(q.account || ''),
        score: q.finalScore ?? q.score ?? null,
        rankScore: q.score ?? null,
        confidence: q.finalConfidence ?? q.confidence ?? null,
        reason: String(q.reason || ''),
        researchedAt: q.researchedAt || null,
        issue: q.issue || null,
        issueUrl: link(q.issueUrl)
      }))
    };
  });
  days.sort((a, b) => (a.day < b.day ? 1 : -1));
  const latest = days[0];
  return {
    instanceUrl: baseUrl,
    dry,
    size: RESEARCH_BATCH_SIZE,
    batch: batches[0] || null,
    // Earlier weeks, newest first; the flow keeps queue records for 90 days
    history: batches.slice(1),
    signals: {
      days: days.length,
      latest: latest
        ? {
            day: latest.day,
            count: Array.isArray(latest.items) ? latest.items.length : 0,
            feedsOk: latest.feedsOk ?? null,
            feedsTotal: latest.feedsTotal ?? null
          }
        : null
    }
  };
}

/** Title marker of the issues the Connector completeness flow files (appmixer-components #3044) */
const COMPLETENESS_MARK = '(completeness)';

/**
 * Where the Connector completeness flow stands: which connectors it has checked, which still wait
 * and in what order, and which it never compares. Reads the same Data Store as the research
 * (`cc:queue` = the order of the deployed flow, `cc:checked:<connector>` = one record per check,
 * `cc:done:<date>` = a finished run) and the flow's issues, found by their title marker.
 * @param {string} userId - caller's email
 */
export async function collectConnectorCompleteness(userId) {
  const { baseUrl, token } = await getOpsSession(userId);
  /** @type {any[]} */
  let records;
  try {
    records = await appmixerGet(baseUrl, token, '/store', {
      storeId: RESEARCH_STORE_ID,
      pattern: '^cc:(queue|checked:|done:)',
      limit: '1000',
      offset: '0'
    });
  } catch (err) {
    const status = /HTTP (\d+)/.exec(message(err))?.[1];
    throw new Error(
      status === '401' || status === '403' || status === '404'
        ? `The Data Store "Connector research" (${RESEARCH_STORE_ID}) is not readable with the Appmixer account of /ops on ${baseUrl} (HTTP ${status}). It belongs to the owner of the Connector completeness flow.`
        : message(err)
    );
  }
  /** @type {any} */
  let queue = null;
  /** @type {Record<string, any>} */
  const checks = {};
  let lastRun = '';
  for (const record of Array.isArray(records) ? records : []) {
    const key = String(record?.key || '');
    let value = record.value;
    if (typeof value === 'string' && /^[[{]/.test(value)) {
      try {
        value = JSON.parse(value);
      } catch {
        continue;
      }
    }
    if (key === 'cc:queue' && value && Array.isArray(value.rows)) queue = value;
    else if (key.startsWith('cc:checked:') && value?.at) checks[key.slice(11)] = value;
    else if (key.startsWith('cc:done:') && String(value) > lastRun) lastRun = String(value);
  }
  if (!queue) {
    throw new Error(
      'The Connector completeness flow has not published its queue yet (no cc:queue record): it writes it on every run (Mon, Wed, Fri 3:30).'
    );
  }

  const issues = await collectCompletenessIssues(userId);
  /** @type {Record<string, any>} */
  const issueOf = {};
  /** @type {Set<string>} */
  const openFor = new Set();
  for (const issue of issues) {
    const connector = issue.title.split(':')[0].trim().toLowerCase();
    if (issue.state === 'OPEN') openFor.add(connector);
    // The newest issue of the connector: a later check files a new one
    if (!issueOf[connector] || issue.number > issueOf[connector].number) issueOf[connector] = issue;
  }

  const day = 24 * 3600e3;
  const now = Date.now();
  const recheckDays = Number(queue.recheckDays) || 120;
  const retryDays = Number(queue.retryDays) || 14;
  const cap = Number(queue.cap) || 5;
  /** @type {Map<string, number>} */
  const position = new Map(
    queue.rows.map((/** @type {any} */ r, /** @type {number} */ i) => [
      String(r.connector).toLowerCase(),
      i + 1
    ])
  );
  /** @type {Map<string, any>} */
  const rowOf = new Map(
    queue.rows.map((/** @type {any} */ r) => [String(r.connector).toLowerCase(), r])
  );
  // The same rule as pickConnector in the flow: a check counts for recheckDays, a failed one for retryDays
  const dueAt = (/** @type {any} */ check) =>
    Date.parse(check.at) + (check.ok === false ? retryDays : recheckDays) * day;

  const checked = Object.entries(checks)
    .map(([connector, check]) => {
      const row = rowOf.get(connector);
      const issue = issueOf[connector] || null;
      return {
        connector: row?.connector || connector,
        position: position.get(connector) ?? null,
        at: check.at,
        ok: check.ok !== false,
        complete: !!check.complete,
        reason: String(check.reason || ''),
        items: Number(check.items) || 0,
        cost: Number(check.cost) || 0,
        dueAt: new Date(dueAt(check)).toISOString(),
        ours: row?.ours ?? null,
        theirs: row?.theirs ?? null,
        issue
      };
    })
    .sort((a, b) => (a.at < b.at ? 1 : -1));

  const waiting = queue.rows
    .filter((/** @type {any} */ r) => {
      const c = String(r.connector).toLowerCase();
      if (openFor.has(c)) return false;
      const check = checks[c];
      return !check || dueAt(check) <= now;
    })
    .map((/** @type {any} */ r) => ({
      connector: r.connector,
      position: position.get(String(r.connector).toLowerCase()),
      ours: r.ours ?? null,
      theirs: r.theirs ?? null,
      gap: r.gap ?? null,
      competitors: [
        r.pd && 'Pipedream',
        r.ap && 'Activepieces',
        r.n8n && 'n8n',
        r.prismatic && 'Prismatic'
      ].filter(Boolean),
      again: !!checks[String(r.connector).toLowerCase()]
    }));

  return {
    instanceUrl: baseUrl,
    scoreboardAt: queue.scoreboardAt || null,
    recheckDays,
    retryDays,
    cap,
    lastRun: lastRun || null,
    total: queue.rows.length,
    open: openFor.size,
    cost: Math.round(checked.reduce((sum, c) => sum + c.cost, 0) * 100) / 100,
    checked,
    waiting,
    unmatched: Array.isArray(queue.unmatched) ? queue.unmatched.map(String) : []
  };
}

/**
 * The issues of the Connector completeness flow in appmixer-components, open and closed, with the
 * Status of their card on the project board. One GraphQL search.
 * @param {string} userId - caller's email
 * @returns {Promise<{ number: number, title: string, url: string, state: string, stateReason: string | null, status: string | null }[]>}
 */
async function collectCompletenessIssues(userId) {
  const { token } = await getGitHubConfig(userId);
  if (!token) throw new Error('No GitHub token to read the completeness issues');
  const search = `repo:Appmixer-ai/appmixer-components "${COMPLETENESS_MARK}" in:title is:issue`;
  const query = `query { search(query: ${JSON.stringify(search)}, type: ISSUE, first: 100) { nodes {
    ... on Issue { number title url state stateReason
      projectItems(first: 5) { nodes { status: fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } } } } } } } }`;
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'appmixer-sanity-check'
    },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`GitHub completeness issues: HTTP ${response.status}`);
  const body = await response.json();
  if (body?.errors?.length && !body?.data?.search) {
    throw new Error(`GitHub completeness issues: ${body.errors[0]?.message || 'query failed'}`);
  }
  return (body?.data?.search?.nodes || [])
    .filter((/** @type {any} */ n) => n?.number && String(n.title).endsWith(COMPLETENESS_MARK))
    .map((/** @type {any} */ n) => ({
      number: n.number,
      title: n.title,
      url: n.url,
      state: n.state,
      stateReason: n.stateReason || null,
      status:
        (n.projectItems?.nodes || [])
          .map((/** @type {any} */ p) => p?.status?.name)
          .find(Boolean) || null
    }));
}
