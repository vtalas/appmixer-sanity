<script>
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import { invalidateAll } from '$app/navigation';
  import { page } from '$app/state';
  import { onMount, tick, untrack } from 'svelte';
  import { Check, ExternalLink, RefreshCw, X } from 'lucide-svelte';

  import Automations from '$lib/components/ops/Automations.svelte';
  import {
    ago,
    automationState,
    ERROR_WINDOWS,
    recentErrors
  } from '$lib/components/ops/automation-state.js';
  import BlockTools from '$lib/components/ops/BlockTools.svelte';
  import Chevron from '$lib/components/ops/Chevron.svelte';
  import RunStep from '$lib/components/ops/RunStep.svelte';
  import { duration } from '$lib/components/ops/run-tree.js';

  let { data } = $props();

  const workflows = $derived(data.workflows?.data);
  const openclaw = $derived(data.openclaw?.data);
  // Errors count, and show in red, only within the window picked here; older ones fade out.
  // The pick is the viewer's own and is remembered in the browser.
  const ERROR_WINDOW_KEY = 'ops.errorWindow';
  let errorWindowKey = $state('24h');
  onMount(() => {
    try {
      const saved = localStorage.getItem(ERROR_WINDOW_KEY);
      if (ERROR_WINDOWS.some((w) => w.key === saved))
        errorWindowKey = /** @type {string} */ (saved);
    } catch {
      // Storage blocked: the default window
    }
  });
  const errorWindow = $derived(
    ERROR_WINDOWS.find((w) => w.key === errorWindowKey) || ERROR_WINDOWS[1]
  );
  /** @param {string} key */
  function pickErrorWindow(key) {
    errorWindowKey = key;
    try {
      localStorage.setItem(ERROR_WINDOW_KEY, key);
    } catch {
      // Not remembered, still applied
    }
  }
  /** One group per repository, each with its active and inactive workflows. */
  const workflowRepos = $derived(
    (workflows?.repos || []).map((/** @type {any} */ group) => ({
      ...group,
      active: group.workflows.filter((/** @type {any} */ w) => !w.inactive),
      inactive: group.workflows.filter((/** @type {any} */ w) => w.inactive)
    }))
  );
  const activeWorkflows = $derived(workflowRepos.flatMap((group) => group.active));
  const automationStates = $derived(
    (data.automations?.data?.flows || []).map((/** @type {any} */ flow) =>
      automationState(flow, recentErrors(flow, errorWindow.key))
    )
  );
  /** @param {string[]} keys */
  const inState = (...keys) => automationStates.filter((s) => keys.includes(s.key)).length;
  const stats = $derived({
    automations: automationStates.length,
    down: inState('stopped', 'silent'),
    withErrors: inState('errors'),
    workflowsFailing: activeWorkflows.filter((w) => w.last?.conclusion === 'failure').length,
    workflowsWaiting: activeWorkflows.reduce((n, w) => n + (w.recent?.waiting || 0), 0)
  });

  let showDeployLog = $state(false);

  // Runs of the pipeline stages on the OpenClaw host, newest first, running ones included. A
  // stage line of the pipeline comment on GitHub links here with ?run=<dir>: its card and the run
  // open and the page scrolls to it. Older cards past the first few stay behind "Show all".
  /** @type {any[]} */
  const pipelineRuns = $derived(openclaw?.pipelineRuns || []);
  const linkedRun = $derived(page.url.searchParams.get('run') || '');
  /** Pipeline runs expanded to their log, report and agent steps, by run directory. */
  /** @type {Record<string, boolean>} */
  let openPipelineRuns = $state({});
  let allPipelineRuns = $state(false);
  const pipelineRunning = $derived(pipelineRuns.filter((run) => run.result === 'running').length);

  // The runs grouped by the board card they worked on: one card per issue, with every stage run
  // for it (Build on the issue, Testing and Fix on its PR) and the @apx-vero mentions on that PR,
  // newest first. The card's place on the board comes from GitHub (data.cards).
  /** @type {Record<string, any>} */
  const boardCards = $derived(data.cards?.data || {});
  /** Statuses a card waits on a person in */
  const WAITING = ['Needs input', 'Review'];
  const cards = $derived.by(() => {
    /** @type {Map<string, any>} */
    const byKey = new Map();
    for (const run of pipelineRuns) {
      const key = run.itemNodeId || run.target || run.issue || (run.pr ? `pr:${run.pr}` : run.dir);
      if (!byKey.has(key)) {
        byKey.set(key, { key, itemNodeId: run.itemNodeId || null, runs: [], mentions: [] });
      }
      byKey.get(key).runs.push(run);
    }
    /** @param {any} run */
    const prOf = (run) =>
      run.pr ||
      Number(
        String(run.prUrl || '')
          .split('/')
          .pop()
      ) ||
      null;
    const list = [...byKey.values()].map((card) => {
      const board = card.itemNodeId ? boardCards[card.itemNodeId] || null : null;
      const prs = [...new Set(card.runs.map(prOf).filter(Boolean))];
      const target =
        card.runs.find((/** @type {any} */ r) => r.target)?.target || card.runs[0].issue;
      return {
        ...card,
        board,
        target,
        prs,
        last: card.runs[0],
        lastAt: card.runs[0].at,
        running: card.runs.some((/** @type {any} */ r) => r.result === 'running'),
        costUsd: card.runs.reduce(
          (/** @type {number} */ sum, /** @type {any} */ r) => sum + (r.agent?.costUsd || 0),
          0
        )
      };
    });
    // The mentions on a card's PR: the mention responder keeps the last few runs
    for (const mention of openclaw?.mentionResponder?.recent || []) {
      const card = list.find((c) => c.prs.includes(mention.pr));
      if (card) card.mentions.push(mention);
    }
    for (const card of list) {
      // One timeline: stage runs and mentions by time, newest first
      card.items = [
        ...card.runs.map((/** @type {any} */ run) => ({ kind: 'run', at: run.at, run })),
        ...card.mentions.map((/** @type {any} */ mention) => ({
          kind: 'mention',
          at: mention.at,
          mention
        }))
      ].sort((a, b) => b.at.localeCompare(a.at));
      if (card.mentions.length && card.mentions[0].at > card.lastAt)
        card.lastAt = card.mentions[0].at;
    }
    // Work under way first, then cards waiting on a person, then the rest; newest first in each
    /** @param {any} c */
    const rank = (c) => (c.running ? 0 : WAITING.includes(c.board?.status) ? 1 : 2);
    return list.sort((a, b) => rank(a) - rank(b) || b.lastAt.localeCompare(a.lastAt));
  });
  /** Mentions on PRs that belong to no card, shown under the OpenClaw host */
  const looseMentions = $derived(
    (openclaw?.mentionResponder?.recent || []).filter(
      (/** @type {any} */ m) => !cards.some((c) => c.prs.includes(m.pr))
    )
  );
  const CARDS_SHOWN = 10;
  /** Cards expanded to their runs, by key */
  /** @type {Record<string, boolean>} */
  let openCards = $state({});
  const shownCards = $derived(
    allPipelineRuns
      ? cards
      : cards.filter(
          (card, i) =>
            i < CARDS_SHOWN ||
            card.running ||
            card.runs.some((/** @type {any} */ r) => r.dir === linkedRun)
        )
  );
  $effect(() => {
    const dir = linkedRun;
    if (!dir || !pipelineRuns.some((run) => run.dir === dir)) return;
    const card = cards.find((c) => c.runs.some((/** @type {any} */ r) => r.dir === dir));
    if (card) untrack(() => (openCards[card.key] = true));
    openPipelineRuns[dir] = true;
    // Untracked: loadTrace reads the load state, and its changes must not run this effect again
    untrack(() => loadTrace(dir));
    tick().then(() => document.getElementById(`run-${dir}`)?.scrollIntoView({ block: 'center' }));
  });
  // A run directory is named <issue or PR>-<yyyymmdd>-<hhmmss> (UTC), so a linked run that is not in
  // the host status yet can be told apart from one that is too old for it.
  const linkedRunAt = $derived.by(() => {
    const m = /^c?\d+-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(linkedRun);
    return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : '';
  });
  const linkedRunMissing = $derived(
    !!linkedRun && !!openclaw?.pipelineRuns && !pipelineRuns.some((run) => run.dir === linkedRun)
  );
  // Started after the status was built: it shows up with the next build (every minute)
  const linkedRunPending = $derived(
    linkedRunMissing &&
      !!linkedRunAt &&
      !!openclaw?.generatedAt &&
      Date.parse(linkedRunAt) >= Date.parse(openclaw.generatedAt) - 60000
  );
  // While it is pending, reload the page data every 30 s for up to 10 minutes; the effect that
  // opens a linked run takes over once it is there
  $effect(() => {
    if (!linkedRunPending) return;
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started > 10 * 60000) clearInterval(timer);
      else invalidateAll();
    }, 30000);
    return () => clearInterval(timer);
  });
  /** @param {number | null | undefined} sec */
  const seconds = (sec) => (sec == null ? '' : duration(sec * 1000));
  /** @param {string} value */
  const stamp = (value) => new Date(value).toLocaleString();

  // The trace of an expanded run, from /api/ops/pipeline-run: the card move, the Appmixer
  // integrations and the OpenClaw hook around it, in order. Loaded once per run.
  /** @type {Record<string, { loading: boolean, error: string | null, events: any[] }>} */
  let traces = $state({});
  /** @type {Record<string, boolean>} */
  let openTraceSteps = $state({});
  /** What is expanded in the run trees of the traces, by path */
  /** @type {Record<string, boolean>} */
  let traceOpen = $state({});
  // Every step of a run's agent turn in full, from /api/ops/agent-steps; null steps = the host
  // keeps no detail file for the run, so only the titles from the status show
  /** @type {Record<string, { loading: boolean, error: string | null, steps: any[] | null }>} */
  let agentSteps = $state({});
  /** @type {Record<string, boolean>} */
  let openAgentSteps = $state({});
  /** Text blocks shown whole after a double click, by key */
  /** @type {Record<string, boolean>} */
  let wholeText = $state({});
  /** @param {string} dir @param {boolean} [retry] - load again after an error */
  async function loadAgentSteps(dir, retry = false) {
    if (agentSteps[dir] && !(retry && agentSteps[dir].error)) return;
    agentSteps[dir] = { loading: true, error: null, steps: null };
    try {
      const response = await fetch(`/api/ops/agent-steps?dir=${encodeURIComponent(dir)}`);
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.message || `HTTP ${response.status}`);
      agentSteps[dir] = { loading: false, error: null, steps: body.steps };
    } catch (err) {
      agentSteps[dir] = {
        loading: false,
        error: err instanceof Error ? err.message : String(err),
        steps: null
      };
    }
  }

  /** @param {string} dir */
  async function loadTrace(dir) {
    loadAgentSteps(dir);
    if (traces[dir] && !traces[dir].error) return;
    traces[dir] = { loading: true, error: null, events: [] };
    try {
      const response = await fetch(`/api/ops/pipeline-run?dir=${encodeURIComponent(dir)}`);
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.message || `HTTP ${response.status}`);
      traces[dir] = { loading: false, error: null, events: body.events || [] };
    } catch (err) {
      traces[dir] = {
        loading: false,
        error: err instanceof Error ? err.message : String(err),
        events: []
      };
    }
  }
  /** Where an event of a trace happened, as a short tag and its colour */
  const SOURCES = /** @type {Record<string, { tag: string, cls: string }>} */ ({
    github: { tag: 'GitHub', cls: 'bg-slate-100 text-slate-700 border-slate-300' },
    appmixer: { tag: 'Appmixer', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
    openclaw: { tag: 'OpenClaw', cls: 'bg-orange-50 text-orange-700 border-orange-200' },
    host: { tag: 'host', cls: 'bg-orange-50 text-orange-800 border-orange-200' }
  });
  /** @param {string} value */
  const clock = (value) =>
    new Date(value).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    });

  let refreshing = $state(false);
  async function refresh() {
    refreshing = true;
    try {
      await invalidateAll();
    } finally {
      refreshing = false;
    }
  }

  /** @param {any} run */

  const runClass = (run) => {
    if (!run) return 'bg-muted text-muted-foreground border-border';
    if (run.status !== 'completed') return 'bg-blue-50 text-blue-700 border-blue-200';
    if (run.conclusion === 'success') return 'bg-green-50 text-green-700 border-green-200';
    if (run.conclusion === 'failure') return 'bg-red-50 text-red-700 border-red-200';
    return 'bg-amber-50 text-amber-800 border-amber-200';
  };
</script>

<svelte:head>
  <title>Operations - Appmixer Sanity Check</title>
</svelte:head>

<!-- A block of text cut to a few lines; the icon in its corner or a double click (or double tap)
     shows it whole -->
{#snippet textBlock(
  /** @type {string} */ key,
  /** @type {string} */ text,
  /** @type {string} */ height
)}
  <div class="relative group">
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <pre
      title={wholeText[key] ? 'Double-click to shorten' : 'Double-click to show all'}
      ondblclick={() => (wholeText[key] = !wholeText[key])}
      class="p-2 pr-16 bg-muted/30 border rounded text-[11px] font-mono whitespace-pre-wrap break-all {wholeText[
        key
      ]
        ? ''
        : `${height} overflow-auto`}">{text}</pre>
    <BlockTools {text} bind:whole={wholeText[key]} />
  </div>
{/snippet}

<!-- One step of an agent turn: a row with its outcome, title, tool and time; opened, the code it
     ran, the calls that code made with their output, and what it returned -->
{#snippet agentStep(/** @type {string} */ dir, /** @type {any} */ s, /** @type {number} */ i)}
  {@const key = `${dir}#${i}`}
  {@const failedCalls = (s.calls || []).filter((/** @type {any} */ c) => c.error).length}
  <li>
    <button
      type="button"
      class="w-full flex items-center gap-2 py-0.5 text-left"
      onclick={() => (openAgentSteps[key] = !openAgentSteps[key])}
    >
      <Chevron open={!!openAgentSteps[key]} />
      <span class="text-muted-foreground w-6 text-right shrink-0">{i + 1}.</span>
      {#if s.error}
        <X size={14} strokeWidth={3} class="shrink-0 text-red-600" aria-label="error" />
      {:else if s.output === null}
        <span class="w-3.5 shrink-0 text-amber-600" title="no result recorded">…</span>
      {:else}
        <Check size={14} strokeWidth={3} class="shrink-0 text-green-600" aria-label="ok" />
      {/if}
      <span class="font-medium truncate">{s.title}</span>
      <code class="text-muted-foreground">{s.tool}</code>
      {#if s.calls?.length}
        <span class="text-muted-foreground whitespace-nowrap"
          >{s.calls.length}
          {s.calls.length === 1 ? 'call' : 'calls'}{#if failedCalls}<span class="text-red-700">
              · {failedCalls} failed</span
            >{/if}</span
        >
      {/if}
      {#if s.durationMs != null}
        <span class="ml-auto text-muted-foreground whitespace-nowrap">{duration(s.durationMs)}</span
        >
      {/if}
    </button>
    {#if openAgentSteps[key]}
      <div class="ml-12 my-1 space-y-1">
        {#if s.input}
          <div class="text-muted-foreground">code</div>
          {@render textBlock(`${key}:in`, s.input, 'max-h-48')}
        {/if}
        {#each s.calls || [] as call, j (j)}
          <div class="border-l-2 pl-2 space-y-1 {call.error ? 'border-red-300' : 'border-border'}">
            <div class="flex items-center gap-2">
              {#if call.error}
                <X size={12} strokeWidth={3} class="shrink-0 text-red-600" />
              {:else}
                <Check size={12} strokeWidth={3} class="shrink-0 text-green-600" />
              {/if}
              <code class="font-medium">{call.tool}</code>
              {#if call.exitCode != null}<span
                  class={call.exitCode ? 'text-red-700' : 'text-muted-foreground'}
                  >exit {call.exitCode}</span
                >{/if}
            </div>
            {@render textBlock(`${key}:c${j}:in`, call.input, 'max-h-32')}
            {#if call.output}
              {@render textBlock(`${key}:c${j}:out`, call.output, 'max-h-48')}
            {/if}
          </div>
        {/each}
        {#if s.output}
          <div class="text-muted-foreground">result</div>
          {@render textBlock(`${key}:out`, s.output, 'max-h-48')}
        {/if}
      </div>
    {/if}
  </li>
{/snippet}

<div class="space-y-8">
  <div class="flex items-center justify-between">
    <div>
      <h1 class="text-3xl font-bold">Operations</h1>
      <p class="text-muted-foreground">
        Everything that runs the connector CI: our Appmixer flows, GitHub workflows and the OpenClaw
        agents
      </p>
    </div>
    <div class="flex items-center gap-3">
      <span class="text-xs text-muted-foreground">Loaded {ago(data.generatedAt)}</span>
      <Button variant="outline" onclick={refresh} disabled={refreshing}>
        <RefreshCw size={15} class="mr-2 {refreshing ? 'animate-spin' : ''}" />
        {refreshing ? 'Refreshing...' : 'Refresh'}
      </Button>
    </div>
  </div>

  <!-- Summary -->
  <div class="grid grid-cols-2 md:grid-cols-5 gap-3">
    <a
      href="#pipeline"
      class="border rounded-lg p-3 hover:bg-muted/50 {pipelineRunning
        ? 'bg-amber-50 border-amber-200'
        : ''}"
    >
      <div class="text-2xl font-bold">{pipelineRunning}</div>
      <div class="text-xs text-muted-foreground">Pipeline stages running</div>
    </a>
    <a
      href="#automations"
      class="border rounded-lg p-3 {stats.down ? 'bg-red-50 border-red-200' : ''}"
    >
      <div class="text-2xl font-bold">{data.automations?.error ? 'error' : stats.down}</div>
      <div class="text-xs text-muted-foreground">
        Automations stopped or silent, of {stats.automations}
      </div>
    </a>
    <a
      href="#automations"
      class="border rounded-lg p-3 {stats.withErrors ? 'bg-amber-50 border-amber-200' : ''}"
    >
      <div class="text-2xl font-bold">{stats.withErrors}</div>
      <div class="text-xs text-muted-foreground">
        Automations with errors ({errorWindow.label})
      </div>
    </a>
    <a
      href="#workflows"
      class="border rounded-lg p-3 {stats.workflowsFailing ? 'bg-red-50 border-red-200' : ''}"
    >
      <div class="text-2xl font-bold">{stats.workflowsFailing}</div>
      <div class="text-xs text-muted-foreground">Workflows whose last run failed</div>
    </a>
    <a
      href="#openclaw"
      class="border rounded-lg p-3 {openclaw?.gateway?.active === false || data.openclaw?.error
        ? 'bg-red-50 border-red-200'
        : ''}"
    >
      <div class="text-2xl font-bold">
        {#if data.openclaw?.error}error{:else if !openclaw?.configured}—{:else}{openclaw.gateway
            ?.active
            ? 'up'
            : 'down'}{/if}
      </div>
      <div class="text-xs text-muted-foreground">OpenClaw gateway</div>
    </a>
  </div>

  <!-- Pipeline runs -->
  <section id="pipeline" class="space-y-3">
    <div class="flex items-baseline gap-4">
      <h2 class="text-xl font-semibold">Pipeline runs</h2>
      <span class="text-xs text-muted-foreground">
        by board card: every stage run on the OpenClaw host and the mentions on its PR, last 14 days{#if openclaw?.generatedAt}
          · host status {ago(openclaw.generatedAt)}, rebuilt every minute{/if}
      </span>
    </div>
    {#if data.openclaw?.error}
      <p class="text-sm text-red-700">{data.openclaw.error}</p>
    {:else if !openclaw?.configured}
      <p class="text-sm text-muted-foreground">OpenClaw status is not configured.</p>
    {:else if !pipelineRuns.length}
      <p class="text-sm text-muted-foreground">
        No stage ran in the last 14 days{#if openclaw && !openclaw.pipelineRuns}
          (the host status has no pipeline runs yet: its builder predates them){/if}.
      </p>
    {:else}
      {#if linkedRunPending}
        <p class="text-sm text-amber-800">
          Run {linkedRun} started at {stamp(linkedRunAt)}, after the host status was last built ({stamp(
            openclaw.generatedAt
          )}). The host rebuilds it every minute; this page checks every 30 seconds and opens the
          run as soon as it is there.
        </p>
      {:else if linkedRunMissing}
        <p class="text-sm text-amber-800">
          Run {linkedRun}{#if linkedRunAt}, started {stamp(linkedRunAt)},{/if} is not in the host status:
          it keeps the runs of the last 14 days.
        </p>
      {/if}
      <!-- One row per run of a stage (Build, Testing, Fix, Doc&Verification): what it ran on,
           its result and summary. A row expands to the stage report, the tail of the runner
           log, the agent's steps and the result callbacks to Appmixer. -->
      <!-- One row per board card: where it stands, its issue and PR, the last result, what it cost.
           Opened, its timeline: every stage run (as below) and the mentions on its PR. -->
      <div class="border rounded-lg divide-y">
        {#each shownCards as card (card.key)}
          {@const cardOpen = !!openCards[card.key]}
          {@const status = card.board?.status}
          <div class="text-xs">
            <button
              type="button"
              class="flex flex-wrap items-center gap-3 w-full text-left px-3 py-2 hover:bg-muted/30"
              onclick={() => (openCards[card.key] = !cardOpen)}
            >
              <Chevron open={cardOpen} />
              <span
                class="px-2 py-0.5 rounded border whitespace-nowrap {card.running
                  ? 'bg-sky-50 text-sky-800 border-sky-300 animate-pulse'
                  : WAITING.includes(status)
                    ? 'bg-amber-50 text-amber-800 border-amber-300'
                    : /done|released/i.test(status || '') || card.board?.state === 'CLOSED'
                      ? 'bg-green-50 text-green-700 border-green-200'
                      : 'bg-muted text-muted-foreground border-border'}"
                title={status
                  ? 'Status on the board now'
                  : 'The card is no longer on the board (removed, or its issue was moved)'}
                >{status || (card.running ? 'running' : 'off the board')}</span
              >
              {#if card.target}
                {@const [repo, number] = card.target.split('#')}
                <a
                  class="font-semibold hover:underline whitespace-nowrap"
                  href="https://github.com/{repo}/issues/{number}"
                  target="_blank"
                  rel="noreferrer"
                  onclick={(e) => e.stopPropagation()}
                  >{repo.replace('Appmixer-ai/appmixer-', '')}#{number}</a
                >
              {/if}
              {#if card.board?.title}<span
                  class="font-medium truncate max-w-xl"
                  title={card.board.title}>{card.board.title}</span
                >{/if}
              {#each card.prs as pr (pr)}
                <a
                  class="hover:underline whitespace-nowrap"
                  href="https://github.com/Appmixer-ai/appmixer-connectors/pull/{pr}"
                  target="_blank"
                  rel="noreferrer"
                  onclick={(e) => e.stopPropagation()}>PR #{pr}</a
                >
              {/each}
              <span class="text-muted-foreground whitespace-nowrap"
                >last: {card.last.name}
                <span
                  class={card.last.result === 'passed'
                    ? 'text-green-700'
                    : card.last.result === 'running'
                      ? 'text-sky-700'
                      : card.last.result === 'blocked'
                        ? 'text-amber-800'
                        : 'text-red-700'}>{card.last.result}</span
                ></span
              >
              <span
                class="ml-auto text-muted-foreground whitespace-nowrap"
                title={stamp(card.lastAt)}
                >{ago(card.lastAt)} · {card.runs.length}
                {card.runs.length === 1 ? 'run' : 'runs'}{#if card.mentions.length}
                  · {card.mentions.length}
                  {card.mentions.length === 1 ? 'mention' : 'mentions'}{/if}{#if card.costUsd}
                  · ${card.costUsd.toFixed(2)}{/if}</span
              >
            </button>
            {#if cardOpen}
              <div class="ml-5 mb-2 mr-2 border-l pl-2 divide-y">
                {#each card.items as item (item.kind + item.at + (item.run?.dir || item.mention?.pr))}
                  {#if item.kind === 'mention'}
                    {@const m = item.mention}
                    <div class="px-3 py-2 flex flex-wrap items-center gap-3">
                      <span
                        class="px-2 py-0.5 rounded border {m.status === 'replied'
                          ? 'bg-green-50 text-green-700 border-green-200'
                          : m.status === 'failed'
                            ? 'bg-red-50 text-red-700 border-red-200'
                            : 'bg-muted text-muted-foreground border-border'}">{m.status}</span
                      >
                      <span class="font-medium">@apx-vero mention</span>
                      <a class="hover:underline" href={m.url} target="_blank" rel="noreferrer"
                        >PR #{m.pr}</a
                      >
                      <span title={stamp(m.at)}>{ago(m.at)}</span>
                      <span class="text-muted-foreground"
                        >{m.mentions?.length || 0} asked · {m.replies?.length || 0} answered{#if m.code_changed}
                          · code changed{/if}{#if m.reason}
                          · {m.reason}{/if}</span
                      >
                    </div>
                  {:else}
                    {@const run = item.run}
                    {@const open = openPipelineRuns[run.dir]}
                    <div
                      id="run-{run.dir}"
                      class="px-3 py-2 text-xs space-y-1 {run.dir === linkedRun
                        ? 'bg-amber-50 ring-1 ring-inset ring-amber-300'
                        : ''}"
                    >
                      <button
                        type="button"
                        class="flex flex-wrap items-center gap-3 w-full text-left"
                        onclick={() => {
                          // `open` is derived from openPipelineRuns: read it before the toggle changes it
                          const opening = !openPipelineRuns[run.dir];
                          openPipelineRuns[run.dir] = opening;
                          if (opening) loadTrace(run.dir);
                        }}
                      >
                        <Chevron open={!!open} />
                        <span
                          class="px-2 py-0.5 rounded border {run.result === 'passed'
                            ? 'bg-green-50 text-green-700 border-green-200'
                            : run.result === 'running'
                              ? 'bg-amber-50 text-amber-800 border-amber-300 animate-pulse'
                              : run.result === 'blocked'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-red-50 text-red-700 border-red-200'}">{run.result}</span
                        >
                        <span class="font-medium">{run.name}</span>
                        {#if run.issue}
                          {@const [repo, number] = run.issue.split('#')}
                          <a
                            class="hover:underline font-medium"
                            href="https://github.com/{repo}/issues/{number}"
                            target="_blank"
                            rel="noreferrer"
                            onclick={(e) => e.stopPropagation()}
                            >{repo.replace('Appmixer-ai/appmixer-', '')}#{number}</a
                          >
                        {:else if run.pr}
                          <a
                            class="hover:underline font-medium"
                            href="https://github.com/Appmixer-ai/appmixer-connectors/pull/{run.pr}"
                            target="_blank"
                            rel="noreferrer"
                            onclick={(e) => e.stopPropagation()}>PR #{run.pr}</a
                          >
                        {/if}
                        {#if run.target && run.target !== run.issue}
                          {@const [repo, number] = run.target.split('#')}
                          <a
                            class="hover:underline"
                            href="https://github.com/{repo}/issues/{number}"
                            target="_blank"
                            rel="noreferrer"
                            onclick={(e) => e.stopPropagation()}
                            >card {repo.replace('Appmixer-ai/appmixer-', '')}#{number}</a
                          >
                        {/if}
                        {#if run.prUrl && !run.pr}
                          <a
                            class="hover:underline font-medium"
                            href={run.prUrl}
                            target="_blank"
                            rel="noreferrer"
                            onclick={(e) => e.stopPropagation()}
                            >→ PR #{run.prUrl.split('/').pop()}</a
                          >
                        {/if}
                        <span title={stamp(run.at)}>{ago(run.at)}</span>
                        <span class="text-muted-foreground">
                          {#if run.result === 'running'}running for {seconds(
                              Math.round((Date.now() - new Date(run.at).getTime()) / 1000)
                            )}{:else}{seconds(run.durationSec)}{/if}
                        </span>
                        {#if run.agent?.costUsd}<span class="text-muted-foreground"
                            >${run.agent.costUsd.toFixed(2)}</span
                          >{/if}
                        {#if run.summary}<span
                            class="text-muted-foreground truncate max-w-2xl"
                            title={run.summary}>{run.summary}</span
                          >{/if}
                      </button>
                      {#if open}
                        <div class="pl-6 space-y-2">
                          <div class="text-muted-foreground">
                            run <code>{run.dir}</code> · {run.hookId} · started {stamp(
                              run.at
                            )}{#if run.finishedAt}
                              · finished {stamp(run.finishedAt)}{/if}{#if run.agent}
                              · {run.agent.model}{/if}
                          </div>
                          <!-- The trace: card move → dispatcher integration → OpenClaw hook → host run →
                     results back → result integration (comment, card move) → next move -->
                          <div class="border rounded p-2 space-y-1">
                            <div class="text-muted-foreground">Trace</div>
                            {#if !traces[run.dir] || traces[run.dir].loading}
                              <div class="text-muted-foreground">Searching the Appmixer log…</div>
                            {:else if traces[run.dir].error}
                              <div class="text-red-700">
                                {traces[run.dir].error}
                                <button
                                  type="button"
                                  class="underline ml-2"
                                  onclick={() => loadTrace(run.dir)}>retry</button
                                >
                              </div>
                            {:else}
                              <ol class="space-y-1">
                                {#each traces[run.dir].events as event, i (i)}
                                  {@const source = SOURCES[event.source] || SOURCES.host}
                                  {@const key = `${run.dir}:${i}`}
                                  <li class="flex flex-wrap items-baseline gap-2">
                                    <span class="font-mono text-muted-foreground w-16 shrink-0"
                                      >{clock(event.at)}</span
                                    >
                                    <span
                                      class="px-1.5 py-0.5 rounded border w-20 text-center shrink-0 {source.cls}"
                                      >{source.tag}</span
                                    >
                                    <span
                                      class={event.status === 'error'
                                        ? 'text-red-700 font-medium'
                                        : event.status === 'running'
                                          ? 'text-amber-800 font-medium'
                                          : event.status === 'info'
                                            ? 'text-muted-foreground italic'
                                            : 'font-medium'}
                                      >{event.status === 'error' ? '✗ ' : ''}{event.title}</span
                                    >
                                    {#if event.detail}<span class="text-muted-foreground"
                                        >{event.detail}</span
                                      >{/if}
                                    {#if event.steps?.length && !event.run}
                                      <button
                                        type="button"
                                        class="text-muted-foreground underline"
                                        onclick={() => (openTraceSteps[key] = !openTraceSteps[key])}
                                        >{openTraceSteps[key]
                                          ? 'hide'
                                          : `${event.steps.length} steps`}</button
                                      >
                                    {/if}
                                    {#if event.flowId}
                                      <a
                                        class="text-muted-foreground hover:underline inline-flex items-center gap-0.5"
                                        href={event.flowId}
                                        target="_blank"
                                        rel="noreferrer"
                                        >designer <ExternalLink class="h-3 w-3" /></a
                                      >
                                    {/if}
                                  </li>
                                  {#if event.run}
                                    <!-- The run as the integration panels draw it: open it for every
                               component and what it received and sent -->
                                    <li class="ml-40 border rounded bg-background px-2">
                                      <RunStep
                                        open={traceOpen}
                                        toggle={(k, value) => (traceOpen[k] = value)}
                                        path={key}
                                        node={event.run.root}
                                        run={event.run}
                                        alone
                                      />
                                    </li>
                                  {:else if openTraceSteps[key]}
                                    <li class="pl-40">
                                      <ol class="list-decimal pl-4 text-muted-foreground">
                                        {#each event.steps as step}
                                          <li class={step.error ? 'text-red-700' : ''}>
                                            {step.label}{step.port
                                              ? ` → ${step.port}`
                                              : ''}{step.text ? ` · ${step.text}` : ''}
                                          </li>
                                        {/each}
                                      </ol>
                                    </li>
                                  {/if}
                                {/each}
                              </ol>
                            {/if}
                          </div>
                          {#if run.result === 'running'}
                            <div class="text-amber-800">
                              Still running. The agent's steps show here once its turn ends; the
                              host status is rebuilt every minute, so refresh for news.
                            </div>
                          {:else if run.result === 'unfinished'}
                            <div class="text-red-700">
                              No result after 3 hours: the run died without reporting. Move the card
                              again to restart the stage.
                            </div>
                          {/if}
                          {#if run.summary}
                            <div class="whitespace-pre-wrap">{run.summary}</div>
                          {/if}
                          {#if run.report}
                            <div class="whitespace-pre-wrap border-l-2 border-amber-300 pl-2">
                              {run.report}
                            </div>
                          {/if}
                          {#if run.log?.length}
                            <div>
                              <div class="text-muted-foreground">
                                Runner log (last {run.log.length} lines)
                              </div>
                              <pre
                                class="whitespace-pre-wrap bg-muted/50 rounded p-2 font-mono text-[11px]">{run.log.join(
                                  '\n'
                                )}</pre>
                            </div>
                          {/if}
                          {#if run.agent?.steps?.length}
                            {@const full = agentSteps[run.dir]}
                            <div>
                              <div class="text-muted-foreground">
                                Agent steps ({seconds(
                                  run.agent.durationSec
                                )}{#if run.agent.toolCalls}, {run.agent.toolCalls} calls{/if}){#if full?.loading}
                                  · loading the details…{:else if full?.error}
                                  · <span class="text-red-700">{full.error}</span>
                                  <button
                                    type="button"
                                    class="underline"
                                    onclick={() => loadAgentSteps(run.dir, true)}>retry</button
                                  >{/if}
                              </div>
                              {#if full?.steps?.length}
                                <ol class="text-xs">
                                  {#each full.steps as s, i (i)}
                                    {@render agentStep(run.dir, s, i)}
                                  {/each}
                                </ol>
                              {:else}
                                <ol class="list-decimal pl-4 text-muted-foreground">
                                  {#each run.agent.steps as step}<li>{step}</li>{/each}
                                </ol>
                              {/if}
                            </div>
                          {/if}
                          {#if run.callback?.length}
                            <div>
                              <div class="text-muted-foreground">Results sent to Appmixer</div>
                              <pre
                                class="whitespace-pre-wrap bg-muted/50 rounded p-2 font-mono text-[11px]">{run.callback.join(
                                  '\n'
                                )}</pre>
                            </div>
                          {/if}
                        </div>
                      {/if}
                    </div>
                  {/if}
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      </div>
      {#if cards.length > shownCards.length || allPipelineRuns}
        <button
          type="button"
          class="text-xs text-muted-foreground hover:underline"
          onclick={() => (allPipelineRuns = !allPipelineRuns)}
          >{allPipelineRuns
            ? 'Show fewer'
            : `Show all ${cards.length} cards (${pipelineRuns.length} runs)`}</button
        >
      {/if}
      {#if data.cards?.error}
        <p class="text-xs text-muted-foreground">
          Board status not loaded: {data.cards.error}
        </p>
      {/if}
    {/if}
  </section>

  <Automations
    automations={data.automations?.data ?? null}
    error={data.automations?.error ?? null}
    {errorWindowKey}
    {pickErrorWindow}
  />

  <!-- GitHub Actions -->
  <section id="workflows" class="space-y-3">
    <div class="flex items-baseline justify-between">
      <h2 class="text-xl font-semibold">GitHub Actions</h2>
      {#if workflows}<span class="text-xs text-muted-foreground"
          >{workflowRepos.map((group) => group.repo).join(' · ')}</span
        >{/if}
    </div>
    {#if data.workflows?.error}
      <div class="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">
        {data.workflows.error}
      </div>
    {:else if workflows}
      {#snippet workflowRow(/** @type {any} */ workflow)}
        <div class="p-3 flex flex-wrap items-center gap-3 text-sm">
          <a
            class="font-medium hover:underline min-w-56"
            href={workflow.url}
            target="_blank"
            rel="noreferrer">{workflow.name}</a
          >
          <span class="text-xs px-2 py-0.5 rounded border {runClass(workflow.last)}">
            {workflow.last
              ? workflow.last.status === 'completed'
                ? workflow.last.conclusion
                : workflow.last.status
              : 'never ran'}
          </span>
          {#if workflow.last}
            <a
              class="text-xs text-muted-foreground hover:text-foreground"
              href={workflow.last.url}
              target="_blank"
              rel="noreferrer"
            >
              {ago(workflow.last.at)} · {workflow.last.event}{workflow.last.branch
                ? ` · ${workflow.last.branch}`
                : ''}
            </a>
          {/if}
          <span class="text-xs text-muted-foreground ml-auto">
            7 d: {workflow.recent.total} runs{#if workflow.recent.failed}, <span
                class="text-red-700">{workflow.recent.failed} failed</span
              >{/if}{#if workflow.recent.waiting}, <span class="text-amber-800"
                >{workflow.recent.waiting} waiting for approval</span
              >{/if}
          </span>
        </div>
      {/snippet}
      {#each workflowRepos as group (group.repo)}
        <div class="space-y-2">
          <a
            class="text-sm font-medium hover:underline"
            href="https://github.com/{group.repo}/actions"
            target="_blank"
            rel="noreferrer">{group.repo}</a
          >
          {#if group.error}
            <div class="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">
              {group.error}
            </div>
          {:else}
            <div class="border rounded-lg divide-y">
              {#each group.active as workflow (workflow.id)}
                {@render workflowRow(workflow)}
              {/each}
              {#if !group.active.length}
                <div class="p-3 text-sm text-muted-foreground">no active workflow</div>
              {/if}
            </div>
            {#if group.inactive.length}
              <details class="border rounded-lg">
                <summary class="px-3 py-2 text-sm text-muted-foreground cursor-pointer">
                  {group.inactive.length} inactive (no run in 30 days — removed files or GitHub-managed)
                </summary>
                <div class="divide-y border-t opacity-70">
                  {#each group.inactive as workflow (workflow.id)}
                    {@render workflowRow(workflow)}
                  {/each}
                </div>
              </details>
            {/if}
          {/if}
        </div>
      {/each}
    {/if}
  </section>

  <!-- OpenClaw -->

  <section id="openclaw" class="space-y-3">
    <h2 class="text-xl font-semibold">OpenClaw host</h2>
    {#if data.openclaw?.error}
      <div class="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">
        {data.openclaw.error}
      </div>
    {:else if !openclaw?.configured}
      <div class="bg-muted rounded-lg p-3 text-sm text-muted-foreground">
        Not configured: set <code>OPENCLAW_STATUS_URL</code> and <code>OPENCLAW_STATUS_TOKEN</code>.
      </div>
    {:else}
      <!-- The host in one box: the gateway, what of components dev it runs, the hooks it maps and
           the mentions that belong to no card above. The runs themselves are in Pipeline runs. -->
      {@const deploy = openclaw.deploy}
      <div class="border rounded-lg p-3 space-y-3 text-sm">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span class="font-medium"
            >{openclaw.gateway?.active ? '🟢 Gateway running' : '🔴 Gateway not running'}</span
          >
          <span class="text-xs text-muted-foreground"
            >OpenClaw {openclaw.version} · host {openclaw.host} · Node {openclaw.node} · disk {openclaw.disk}
            · status {ago(openclaw.generatedAt)}</span
          >
          {#if openclaw.update?.available}
            <Badge variant="outline" class="text-amber-800"
              >update available: {openclaw.update.latest}</Badge
            >
          {/if}
        </div>

        <!-- The OpenClaw cron job openclaw-deploy keeps the host on appmixer-components dev -->
        {#if deploy}
          <div class="space-y-0.5 text-xs">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-medium text-sm">Deploy from dev</span>
              {#if !deploy.cron}
                <Badge variant="outline" class="text-red-700">cron job missing</Badge>
              {:else if !deploy.cron.enabled}
                <Badge variant="outline" class="text-amber-800">disabled</Badge>
              {:else if deploy.cron.lastStatus && deploy.cron.lastStatus !== 'ok'}
                <Badge variant="outline" class="text-red-700"
                  >last run {deploy.cron.lastStatus}</Badge
                >
              {/if}
              {#if deploy.restartPending}
                <Badge variant="outline" class="text-amber-800">gateway restart pending</Badge>
              {/if}
              {#if deploy.commit}
                <span class="text-muted-foreground"
                  >runs <a
                    class="hover:underline"
                    href="https://github.com/Appmixer-ai/appmixer-components/commit/{deploy.commit
                      .sha}"
                    target="_blank"
                    rel="noreferrer"><code>{deploy.commit.sha.slice(0, 8)}</code></a
                  >
                  {deploy.commit.subject} · {ago(deploy.commit.at)}</span
                >
              {/if}
              {#if deploy.cron}
                <span class="text-muted-foreground"
                  >· checks every {deploy.cron.everyMin} min, last {ago(
                    deploy.cron.lastRunAt
                  )}</span
                >
              {/if}
            </div>
            {#each (deploy.log || []).slice(0, showDeployLog ? undefined : 3) as entry, i (i)}
              <div class={/FAILED|not deployed/.test(entry.text) ? 'text-red-700' : ''}>
                <span class="text-muted-foreground">{ago(entry.at)}</span>
                {entry.text}
              </div>
            {/each}
            {#if (deploy.log || []).length > 3}
              <button
                type="button"
                class="text-muted-foreground hover:underline"
                onclick={() => (showDeployLog = !showDeployLog)}
                >{showDeployLog ? 'less' : `${deploy.log.length - 3} more`}</button
              >
            {/if}
          </div>
        {/if}

        <!-- Every hook the gateway maps, one line each -->
        <div class="text-xs">
          <div class="font-medium text-sm mb-1">
            Hooks on {openclaw.publicHost || 'the gateway'}
          </div>
          <table class="w-full">
            <tbody class="divide-y">
              {#each openclaw.hooks || [] as hook (hook.id)}
                <tr title={hook.description || ''}>
                  <td class="py-1 pr-3 font-medium whitespace-nowrap">
                    {hook.id}
                    {#if hook.exposed === false}<Badge variant="outline" class="ml-1 text-red-700"
                        >not exposed by nginx</Badge
                      >{/if}
                  </td>
                  <td class="py-1 pr-3 whitespace-nowrap">{hook.agentId}</td>
                  <td class="py-1 pr-3 text-muted-foreground whitespace-nowrap"
                    >{String(hook.model || '').replace(/^anthropic\//, '')}</td
                  >
                  <td class="py-1 pr-3 text-muted-foreground whitespace-nowrap"
                    >{hook.sessionMode ||
                      '—'}{#if hook.sessionMode === 'persistent' && hook.sessionKey}
                      <code class="ml-1">{hook.sessionKey}</code>{/if}</td
                  >
                  <td class="py-1 text-muted-foreground whitespace-nowrap text-right"
                    >{#if hook.timeoutSeconds}{Math.round(hook.timeoutSeconds / 60)} min{/if}</td
                  >
                </tr>
              {/each}
            </tbody>
          </table>
        </div>

        <!-- Mentions on PRs that belong to no card above: they would show nowhere else -->
        {#if looseMentions.length}
          <div class="text-xs space-y-1">
            <div class="font-medium text-sm">Mentions outside the pipeline cards</div>
            {#each looseMentions as m (m.at + m.pr)}
              <div class="flex flex-wrap items-center gap-3">
                <span
                  class="px-2 py-0.5 rounded border {m.status === 'replied'
                    ? 'bg-green-50 text-green-700 border-green-200'
                    : m.status === 'failed'
                      ? 'bg-red-50 text-red-700 border-red-200'
                      : 'bg-muted text-muted-foreground border-border'}">{m.status}</span
                >
                <a class="hover:underline font-medium" href={m.url} target="_blank" rel="noreferrer"
                  >PR #{m.pr}{#if m.title}
                    · {m.title}{/if}</a
                >
                <span class="text-muted-foreground" title={stamp(m.at)}>{ago(m.at)}</span>
                <span class="text-muted-foreground"
                  >{m.mentions?.length || 0} asked · {m.replies?.length || 0} answered{#if m.reason}
                    · {m.reason}{/if}</span
                >
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
  </section>
</div>
