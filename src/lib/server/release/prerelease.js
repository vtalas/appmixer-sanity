/**
 * Pre-release: connectors that are in the pipeline but not on the development
 * branch yet.
 *
 * Source = open issues labelled `new connector` in the issue repository. The
 * connector is named by an `appmixer:<ref>` label (`appmixer:microsoft:dynamics`
 * → `microsoft/dynamics`), taken from the issue itself or, when the issue has
 * none, from the pull requests linked to it (the PR labelling flow puts the
 * label on the PR as soon as it has a bundle.json). Issues without a name are
 * only counted.
 *
 * The module is pure: GitHub is reached through the injected `graphql`
 * function, so it runs outside SvelteKit as well.
 */

const LABEL_PREFIX = 'appmixer:';
const PAGE_SIZE = 50;
const MAX_PAGES = 10;

/**
 * @typedef {(query: string) => Promise<{data?: any, errors?: Array<{type?: string, message: string}>}>} Graphql
 */

const str = (value) => JSON.stringify(String(value));

/** `appmixer:microsoft:dynamics` → `microsoft/dynamics` */
export function connectorOfLabel(label) {
  return label.startsWith(LABEL_PREFIX)
    ? label.slice(LABEL_PREFIX.length).replace(/:/g, '/')
    : null;
}

const connectorLabels = (labels) =>
  (labels?.nodes || []).map((l) => l.name).filter((name) => name.startsWith(LABEL_PREFIX));

function searchQuery(repo, label, after) {
  const q = `repo:${repo} is:issue is:open label:${str(label)}`;
  return `query {
  search(type: ISSUE, first: ${PAGE_SIZE}, query: ${str(q)}${after ? `, after: ${str(after)}` : ''}) {
    pageInfo { hasNextPage endCursor }
    nodes { ... on Issue {
      number title url createdAt updatedAt
      labels(first: 30) { nodes { name } }
      closedByPullRequestsReferences(first: 10, includeClosedPrs: true) { nodes {
        number title url state isDraft
        repository { nameWithOwner }
        labels(first: 20) { nodes { name } }
      } }
      projectItems(first: 10) { nodes {
        project { number owner { ... on Organization { login } ... on User { login } } }
        fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name updatedAt } }
      } }
    } }
  }
}`;
}

/**
 * One issue → one pre-release entry, or null when it names no connector.
 * @param {any} issue
 * @param {{owner: string, number: number}} project
 */
export function describeIssue(issue, project) {
  const prs = (issue.closedByPullRequestsReferences?.nodes || []).map((pr) => ({
    number: pr.number,
    title: pr.title,
    url: pr.url,
    state: pr.isDraft && pr.state === 'OPEN' ? 'DRAFT' : pr.state,
    repo: pr.repository?.nameWithOwner,
    labels: connectorLabels(pr.labels)
  }));

  // The issue's own label wins; else the labels of its open PRs, else of any PR
  let labels = connectorLabels(issue.labels);
  let via = 'issue';
  if (!labels.length) {
    const open = prs.filter((pr) => pr.state === 'OPEN' || pr.state === 'DRAFT');
    labels = [
      ...new Set((open.some((pr) => pr.labels.length) ? open : prs).flatMap((pr) => pr.labels))
    ];
    via = 'pr';
  }
  if (!labels.length) return null;

  const item = (issue.projectItems?.nodes || []).find(
    (node) =>
      node.project?.number === project.number && node.project?.owner?.login === project.owner
  );

  return {
    connectors: labels.map(connectorOfLabel),
    labels,
    via,
    issue: {
      number: issue.number,
      title: issue.title,
      url: issue.url,
      createdAt: issue.createdAt,
      updatedAt: issue.updatedAt
    },
    status: item ? item.fieldValueByName?.name || null : undefined,
    // when the card last moved on the project (the latest step of its history)
    movedAt: item?.fieldValueByName?.updatedAt || null,
    prs: prs.map(({ labels: _, ...pr }) => pr)
  };
}

/**
 * @param {{graphql: Graphql, repo: string, label: string, project: {owner: string, number: number}}} options
 * @returns {Promise<{items: any[], unnamed: number, error: string | null}>}
 */
export async function loadPrerelease({ graphql, repo, label, project }) {
  const issues = [];
  let error = null;
  let after = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await graphql(searchQuery(repo, label, after));
    const errors = response.errors || [];
    const search = response.data?.search;
    if (!search) throw new Error(errors[0]?.message || 'The GitHub GraphQL API returned no data');
    // Without read:project the Status comes back empty with an error — the
    // list is still worth showing
    if (errors.some((e) => e.type === 'INSUFFICIENT_SCOPES')) {
      error = 'The GitHub token cannot read projects (read:project) — statuses are missing';
    }
    issues.push(...search.nodes.filter(Boolean));
    if (!search.pageInfo.hasNextPage) break;
    after = search.pageInfo.endCursor;
  }

  const items = [];
  let unnamed = 0;
  for (const issue of issues) {
    const entry = describeIssue(issue, project);
    if (entry) items.push(entry);
    else unnamed++;
  }
  return { items, unnamed, error };
}
