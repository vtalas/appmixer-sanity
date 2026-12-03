import { isAdmin } from '$lib/admin.js';
import { compareReleases } from '$lib/server/release/compare.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals }) {
  const session = await locals.auth();
  const userId = session?.user?.email;
  const admin = isAdmin(userId);

  try {
    // `readiness`, `docs` and `prerelease` stay promises — SvelteKit streams them to the page
    // once they are in, the comparison renders right away
    return {
      ...(await compareReleases(userId, { readiness: true, docs: true, prerelease: true })),
      isAdmin: admin,
      error: null
    };
  } catch (e) {
    console.error('Release comparison failed:', e);
    return {
      source: null,
      target: null,
      connectors: [],
      namespaces: [],
      readiness: null,
      docs: null,
      prerelease: null,
      isAdmin: admin,
      error: /** @type {any} */ (e)?.message || 'Release comparison failed'
    };
  }
}
