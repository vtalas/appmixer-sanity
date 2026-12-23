/** Shared by the run tree (RunStep.svelte) and the pages that show it: /ops and /ops/flow/[flowId]. */

/** The bar that ties an input to what came of it, by how the message ended */
export const messageBar = /** @type {Record<string, string>} */ ({
  ok: 'border-l-green-500/70',
  retried: 'border-l-amber-500/80',
  error: 'border-l-red-500/80',
  none: 'border-l-border'
});

/** @type {Record<string, string>} */
export const severityClass = {
  error: 'bg-red-50 text-red-700 border-red-200',
  warn: 'bg-amber-50 text-amber-800 border-amber-200',
  info: 'bg-muted text-muted-foreground border-border'
};

/** @type {Record<string, string>} */
export const statusClass = {
  ok: 'bg-green-50 text-green-700 border-green-200',
  error: severityClass.error,
  retried: severityClass.warn,
  info: severityClass.info
};

/**
 * When a run started, the way one would say it: "Today 14:40" with "10 minutes ago" while
 * it is less than an hour old, "Yesterday 14:40", then "3 days ago" with the date.
 * @param {string} value
 */
export function when(value) {
  const date = new Date(value);
  /** @param {Date} d */
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(new Date()) - midnight(date)) / 86400000);
  const time = date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  });
  if (days > 1) {
    return { day: `${days} days ago`, more: `${date.toLocaleDateString()} ${time}` };
  }
  const minutes = Math.floor((Date.now() - date.getTime()) / 60000);
  return {
    day: `${days === 1 ? 'Yesterday' : 'Today'} ${time}`,
    more:
      minutes >= 60
        ? ''
        : minutes < 1
          ? 'just now'
          : `${minutes} minute${minutes === 1 ? '' : 's'} ago`
  };
}

/** @param {number} ms */
export function duration(ms) {
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`;
}

/**
 * The components a component's output went to, whichever port they hang on.
 * @param {any} node
 * @returns {any[]}
 */
export const below = (node) => [
  ...(node.ports || []).flatMap((/** @type {any} */ port) => port.children),
  ...node.children
];

/**
 * What a component of a run has to say for itself on its row.
 * @param {any} node
 */
export function outcome(node) {
  if (node.error) return node.error;
  if (node.retries) {
    return `succeeded after ${node.retries} failed attempt${node.retries === 1 ? '' : 's'}`;
  }
  const output = node.entries.findLast((/** @type {any} */ e) => e.direction === 'out');
  return output && output.summary !== '{}' ? output.summary : '';
}

/**
 * A component's type without the vendor prefix: its connector, module and component, e.g.
 * `github.project.StatusChanged`.
 * @param {string | null | undefined} type
 */
export const componentType = (type) => (type ? type.replace(/^appmixer\./, '') : '');

/**
 * An entry's detail cut into tokens to colour, when it is JSON; anything else stays one
 * plain token.
 * @param {string} text
 * @returns {Array<{ text: string, kind: string }>}
 */
export function jsonTokens(text) {
  if (!/^\s*[[{]/.test(text)) return [{ text, kind: '' }];
  /** @type {Array<{ text: string, kind: string }>} */
  const tokens = [];
  const pattern =
    /("(?:[^"\\\n]|\\.)*")(\s*:)?|(?<=(?::|^\s*|\[)\s?)(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?=,?$)/gm;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0;
    if (at > last) tokens.push({ text: text.slice(last, at), kind: '' });
    if (match[2]) {
      tokens.push({ text: match[1], kind: 'key' }, { text: match[2], kind: '' });
    } else {
      tokens.push({ text: match[0], kind: match[1] ? 'string' : 'literal' });
    }
    last = at + match[0].length;
  }
  if (last < text.length) tokens.push({ text: text.slice(last), kind: '' });
  return tokens;
}

/** @type {Record<string, string>} */
export const tokenClass = {
  key: 'text-sky-800',
  string: 'text-emerald-800',
  literal: 'text-amber-700'
};
