import { settle } from '$lib/server/ops/appmixer.js';
import { collectConnectorCompleteness } from '$lib/server/ops/reports.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals }) {
  const session = await locals.auth();
  return settle(() => collectConnectorCompleteness(session?.user?.email ?? ''));
}
