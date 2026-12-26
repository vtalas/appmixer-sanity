/**
 * What state an automation on /ops is in. A log full of successes says nothing about a flow that
 * no longer runs, so stopped and silent come before errors.
 */

/** The windows errors can be counted in */
export const ERROR_WINDOWS = [
  { key: '1h', label: '1 h', ms: 3600e3 },
  { key: '24h', label: '24 h', ms: 24 * 3600e3 },
  { key: '3d', label: '3 d', ms: 3 * 24 * 3600e3 },
  { key: '7d', label: '7 d', ms: 7 * 24 * 3600e3 }
];

/**
 * Errors of an automation within a window.
 * @param {any} flow
 * @param {string} key - of ERROR_WINDOWS
 * @returns {number}
 */
export const recentErrors = (flow, key) => flow.errors?.byWindow?.[key] || 0;

const UNIT_MS = /** @type {Record<string, number>} */ ({ m: 60e3, h: 3600e3, d: 24 * 3600e3 });

/**
 * "26h" as milliseconds; null for an empty or unreadable value.
 * @param {string} value
 */
export function periodMs(value) {
  const m = /^(\d+)([mhd])$/.exec(String(value || '').trim());
  return m ? Number(m[1]) * UNIT_MS[m[2]] : null;
}

/** @param {string | null | undefined} value */
export function ago(value) {
  if (!value) return '—';
  const diff = Date.now() - new Date(value).getTime();
  if (isNaN(diff)) return '—';
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/**
 * @param {any} flow - an automation as collectAutomations returns it
 * @param {number} errors - its errors within the window the viewer picked
 * @param {number} [now]
 * @returns {{ key: 'stopped' | 'silent' | 'errors' | 'outdated' | 'ok', label: string, why: string }}
 */
export function automationState(flow, errors, now = Date.now()) {
  if (flow.stage === 'no instance')
    return { key: 'stopped', label: 'no instance', why: 'Nothing runs this integration.' };
  if (flow.stage !== 'running') {
    const since = flow.stopped ? ` ${ago(flow.stopped)}` : '';
    return {
      key: 'stopped',
      label: flow.stage || 'stopped',
      why: flow.stopReason
        ? `Stopped by the engine${since}: ${flow.stopReason}`
        : `Stopped${since}, no reason in the log.`
    };
  }
  const expected = periodMs(flow.expectEvery);
  if (expected && flow.activityKnown) {
    // A flow just started has not had the time to do anything yet
    const since = Math.max(Date.parse(flow.lastActivity) || 0, Date.parse(flow.started) || 0);
    if (now - since > expected) {
      return {
        key: 'silent',
        label: 'silent',
        why: `Runs, but its last log entry is ${
          flow.lastActivity ? ago(flow.lastActivity) : 'more than 30 days old'
        }; expected at least every ${flow.expectEvery}.`
      };
    }
  }
  if (errors) return { key: 'errors', label: 'errors', why: '' };
  if (flow.outdated)
    return {
      key: 'outdated',
      label: 'behind template',
      why: 'The template has a newer revision: update the instance.'
    };
  return { key: 'ok', label: 'running', why: '' };
}
