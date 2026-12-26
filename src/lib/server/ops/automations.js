/**
 * The automations on /ops: every flow of the instance that says it is one of ours. A flow is
 * listed by its custom fields alone, so a new automation shows up without a change here:
 *
 *   category     "ops_automation"
 *   group        the heading it is listed under, e.g. "pipeline"
 *   expectEvery  how often it writes to its log at the very least, e.g. "26h" for a daily flow;
 *                left out for a flow that waits for something to happen
 *
 * An integration carries the fields on its template too: updating the instances overwrites
 * theirs with the template's.
 */

import {
  appmixerGet,
  firstLine,
  getFlowSession,
  getOpsSession,
  message,
  OPS_CATEGORY,
  redact
} from './appmixer.js';

/** Days of the error histogram, and the longest window errors are counted in */
const ERROR_DAYS = 7;
/** The windows /ops lets you count errors in */
const ERROR_WINDOWS = ['1h', '24h', '3d', `${ERROR_DAYS}d`];
/** How far back the last activity is looked for */
const ACTIVITY_DAYS = 30;
/** Types that run; drafts and templates never do */
const RUNNING_TYPES = ['automation', 'integration-instance', 'custom-integration-instance'];

/**
 * @typedef {{ byWindow: Record<string, number>, buckets: { day: string, count: number }[],
 *   last: { at: string, component: string, message: string } | null }} FlowErrors
 */

/**
 * Last activity and error counts of all the flows, in one log search.
 * @param {string} baseUrl
 * @param {string} token
 * @param {string[]} flowIds
 * @returns {Promise<Map<string, { lastActivity: string | null, errors: FlowErrors }>>}
 */
async function flowActivity(baseUrl, token, flowIds) {
  const data = await appmixerGet(
    baseUrl,
    token,
    '/logs',
    { flowId: flowIds, query: `gridTimestamp:>now-${ACTIVITY_DAYS}d`, size: '0' },
    {
      aggs: {
        flows: {
          terms: { field: 'flowId.keyword', size: flowIds.length },
          aggs: {
            last: { max: { field: 'gridTimestamp' } },
            errors: {
              filter: { term: { severity: 'error' } },
              aggs: {
                windows: {
                  date_range: {
                    field: 'gridTimestamp',
                    ranges: ERROR_WINDOWS.map((key) => ({ key, from: `now-${key}` }))
                  }
                },
                days: {
                  date_histogram: {
                    field: 'gridTimestamp',
                    calendar_interval: '1d',
                    time_zone: 'UTC',
                    min_doc_count: 1
                  }
                }
              }
            }
          }
        }
      }
    }
  );
  const days = Array.from({ length: ERROR_DAYS }, (_, i) =>
    new Date(Date.now() - (ERROR_DAYS - 1 - i) * 24 * 3600e3).toISOString().slice(0, 10)
  );
  /** @type {any[]} */
  const buckets = data.aggregations?.flows?.buckets || [];
  return new Map(
    buckets.map((flow) => {
      /** @type {Map<string, number>} */
      const perDay = new Map(
        flow.errors.days.buckets.map((/** @type {any} */ b) => [
          String(b.key_as_string).slice(0, 10),
          b.doc_count
        ])
      );
      return [
        flow.key,
        {
          lastActivity: flow.last.value ? new Date(flow.last.value).toISOString() : null,
          errors: {
            byWindow: Object.fromEntries(
              flow.errors.windows.buckets.map((/** @type {any} */ b) => [b.key, b.doc_count])
            ),
            buckets: days.map((day) => ({ day, count: perDay.get(day) || 0 })),
            last: null
          }
        }
      ];
    })
  );
}

/**
 * The newest error of a flow. A search of its own: the log search aggregates counts only.
 * @param {string} baseUrl
 * @param {string} token
 * @param {string} flowId
 * @returns {Promise<FlowErrors['last']>}
 */
async function lastError(baseUrl, token, flowId) {
  const data = await appmixerGet(baseUrl, token, '/logs', {
    flowId,
    query: `severity:error AND gridTimestamp:>now-${ERROR_DAYS}d`,
    sort: 'gridTimestamp:desc',
    size: '1'
  });
  const hit = (data.hits || [])[0];
  if (!hit) return null;
  return {
    at: hit.gridTimestamp,
    // Flow-level errors (start, stop) carry no component
    component:
      String(hit.componentType || '')
        .split('.')
        .pop() || 'flow',
    message: redact(firstLine(hit.err) || String(hit.msg || ''))
  };
}

/**
 * Why the engine stopped a flow, from the entry it logs just before the stop ("Stopping flow:
 * Invalid authentication."). It is an `info` entry, so no error count shows it. Empty when a
 * person stopped the flow.
 * @param {string} baseUrl
 * @param {string} token
 * @param {{ flowId: string, stopped?: string }} flow
 */
async function stopReason(baseUrl, token, flow) {
  if (!flow.stopped) return '';
  const data = await appmixerGet(baseUrl, token, '/logs', {
    flowId: flow.flowId,
    query: 'NOT _exists_:componentId',
    sort: 'gridTimestamp:desc',
    size: '5'
  });
  const at = Date.parse(flow.stopped);
  for (const hit of data.hits || []) {
    const reason = /^Stopping flow:\s*(.+)$/s.exec(String(hit.msg || ''))?.[1];
    if (reason && Math.abs(Date.parse(hit.gridTimestamp) - at) < 5 * 60e3) return redact(reason);
  }
  return '';
}

/**
 * The HTTP components of a flow and the URLs they post to — what it calls outside Appmixer (an
 * OpenClaw hook, for one). Only the fixed part of a URL is kept: no query string.
 * @param {Record<string, any>} components - the flow descriptor
 * @returns {{ label: string, url: string }[]}
 */
function outgoingWebhooks(components) {
  /** @type {{ label: string, url: string }[]} */
  const found = [];
  for (const component of Object.values(components)) {
    if (!/^appmixer\.utils\.http\./.test(component.type || '')) continue;
    for (const source of Object.values(component.config?.transform?.in || {})) {
      for (const port of Object.values(source || {})) {
        const url = String(port?.lambda?.url || '').split('?')[0];
        if (url) found.push({ label: component.label || component.type.split('.').pop(), url });
      }
    }
  }
  return found;
}

/**
 * Every automation of the instance with its state, last activity and errors. An integration
 * nobody runs is listed too, by its template.
 * @param {string} userId - caller's email, or '' for the env configuration
 */
export async function collectAutomations(userId) {
  const { baseUrl, uiUrl, token } = await getOpsSession(userId);
  /** @type {any[]} */
  const tagged = await appmixerGet(baseUrl, token, '/flows', {
    filter: `customFields.category:${OPS_CATEGORY}`,
    projection:
      'flowId,name,description,type,stage,started,stopped,revision,templateId,customFields,flow',
    limit: '500'
  });
  const running = tagged.filter((f) => RUNNING_TYPES.includes(f.type || 'automation'));
  const templates = tagged.filter((f) => f.type === 'integration-template');
  const unused = templates.filter((t) => !running.some((f) => f.templateId === t.flowId));

  // Without the log the list still says what runs and what does not
  /** @type {string | null} */
  let logError = null;
  const activity = running.length
    ? await flowActivity(
        baseUrl,
        token,
        running.map((f) => f.flowId)
      ).catch((err) => {
        logError = message(err);
        return null;
      })
    : null;

  const flows = await Promise.all(
    [...running, ...unused].map(async (flow) => {
      const isTemplate = flow.type === 'integration-template';
      const stage = isTemplate ? 'no instance' : String(flow.stage || '');
      const seen = activity?.get(flow.flowId);
      const errors = seen?.errors || null;
      const [last, reason] = await Promise.all([
        errors?.byWindow[`${ERROR_DAYS}d`]
          ? lastError(baseUrl, token, flow.flowId).catch(() => null)
          : null,
        stage === 'stopped' ? stopReason(baseUrl, token, flow).catch(() => '') : ''
      ]);
      const template = templates.find((t) => t.flowId === flow.templateId);
      return {
        flowId: String(flow.flowId),
        name: String(flow.name || flow.flowId),
        description: String(flow.description || ''),
        group: String(flow.customFields?.group || ''),
        expectEvery: String(flow.customFields?.expectEvery || ''),
        stage,
        started: flow.started || null,
        stopped: flow.stopped || null,
        stopReason: reason,
        /** An instance keeps the revision it was last updated to */
        outdated:
          template?.revision != null &&
          flow.revision != null &&
          Number(flow.revision) < Number(template.revision),
        /** False when the log could not be searched: no activity is then not silence */
        activityKnown: !isTemplate && !!activity,
        lastActivity: seen?.lastActivity || null,
        errors: errors && { ...errors, last },
        designer: `${uiUrl}/designer/${flow.flowId}`,
        webhooks: outgoingWebhooks(flow.flow || {}),
        /** OpenClaw hooks the flow posts to, filled in by linkHooksToCallers */
        hooks: /** @type {string[]} */ ([])
      };
    })
  );
  return {
    instanceUrl: baseUrl,
    category: OPS_CATEGORY,
    logError,
    flows: flows.sort((a, b) => a.name.localeCompare(b.name))
  };
}

/**
 * One flow for its log page (`/ops/flow/<id>`): what it is and where its designer is. With
 * `unreachable` when neither the shared connection nor the viewer's account may read it.
 * @param {string} userId - caller's email
 * @param {string} flowId
 */
export async function flowInfo(userId, flowId) {
  const { baseUrl, uiUrl, token } = await getFlowSession(userId, flowId);
  const flow = await appmixerGet(baseUrl, token, `/flows/${flowId}`, {
    projection: 'flowId,name,description,stage'
  }).catch((err) => ({ error: message(err) }));
  return {
    instanceUrl: baseUrl,
    designer: `${uiUrl}/designer/${flowId}`,
    name: flow?.name || '',
    description: flow?.description || '',
    stage: flow?.stage || null,
    unreachable: flow?.error ? unreachable(flow.error) : null
  };
}

/** @param {string} error - "/flows/<id>: HTTP 404" */
function unreachable(error) {
  const status = /HTTP (\d+)/.exec(error)?.[1];
  if (status === '404') return 'not found on this instance (deleted?)';
  if (status === '401' || status === '403')
    return "not readable with the configured Appmixer account (someone else's flow?)";
  return error;
}
