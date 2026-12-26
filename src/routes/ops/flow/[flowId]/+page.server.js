import { error } from '@sveltejs/kit';
import { flowInfo } from '$lib/server/ops/automations.js';

const FLOW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /ops/flow/<id>[?t=<from>-<to>] — the log of one flow as the run tree of /ops. The report of the
 * pipeline's Testing stage links here for every flow it ran; `t` (epoch seconds) is the time of
 * that test, as the flow keeps the runs of earlier tests in its log.
 * @type {import('./$types').PageServerLoad}
 */
export async function load({ locals, params, url }) {
  if (!FLOW_ID.test(params.flowId)) throw error(404, 'Not a flow id');
  const session = await locals.auth();
  const time = /^(\d{10})-(\d{10})$/.exec(url.searchParams.get('t') || '');
  const iso = (/** @type {string} */ seconds) => new Date(Number(seconds) * 1000).toISOString();
  return {
    flowId: params.flowId,
    window: time ? { from: iso(time[1]), to: iso(time[2]) } : null,
    flow: await flowInfo(session?.user?.email ?? '', params.flowId).catch((err) => ({
      instanceUrl: '',
      designer: '',
      name: '',
      description: '',
      stage: null,
      unreachable: err instanceof Error ? err.message : String(err)
    }))
  };
}
