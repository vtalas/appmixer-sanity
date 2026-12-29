import { settle } from '$lib/server/ops/appmixer.js';
import { collectConnectorResearch } from '$lib/server/ops/reports.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, url }) {
  const session = await locals.auth();
  // ?dry=1 shows the batch of a dry test run of the flow
  const dry = url.searchParams.get('dry') === '1';
  return settle(() => collectConnectorResearch(session?.user?.email ?? '', dry));
}
