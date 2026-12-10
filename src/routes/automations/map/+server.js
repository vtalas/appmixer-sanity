import { serveRepoPage } from '$lib/server/repo-page.js';

// The automation map generated in appmixer-components (docs/automations, node check.mjs --write).
const SOURCE = {
  repo: 'Appmixer-ai/appmixer-components',
  ref: 'dev',
  path: 'docs/automations/index.html'
};

/** @type {import('./$types').RequestHandler} */
export function GET(event) {
  return serveRepoPage(event, SOURCE);
}
