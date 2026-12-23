<script>
  import { onMount } from 'svelte';
  import { ExternalLink, RefreshCw } from 'lucide-svelte';
  import { Badge } from '$lib/components/ui/badge';
  import RunStep from '$lib/components/ops/RunStep.svelte';

  let { data } = $props();

  /** @type {any[]} */
  let runs = $state([]);
  /** Where the page after the runs shown starts; null: there is none */
  /** @type {string | null} */
  let next = $state(null);
  let loading = $state(false);
  /** @type {string | null} */
  let failed = $state(null);
  let errorsOnly = $state(false);
  /** Only the runs of the linked test; the others are one click away */
  let testOnly = $state(true);
  /** What is expanded in the run trees, by path */
  /** @type {Record<string, boolean>} */
  let open = $state({});

  const time = (/** @type {string} */ value) =>
    new Date(value).toLocaleTimeString([], { hourCycle: 'h23' });

  /** Loads the newest runs, or with `more` the page after the ones shown. */
  async function load(more = false) {
    loading = true;
    failed = null;
    if (!more) {
      runs = [];
      next = null;
    }
    const query = new URLSearchParams({ flowId: data.flowId });
    if (errorsOnly) query.set('errors', '1');
    if (more && next) query.set('before', next);
    if (data.window && testOnly) {
      query.set('from', data.window.from);
      query.set('to', data.window.to);
    }
    try {
      const response = await fetch(`/api/ops/runs?${query}`);
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.message || `HTTP ${response.status}`);
      // A run with errors on both sides of a page boundary comes with both pages
      const known = new Set(runs.map((run) => run.id));
      const added = body.runs.filter((/** @type {any} */ run) => !known.has(run.id));
      // A test has a few runs: open them, so the way to the failure, or to where the flow stopped
      // without one, shows at once. Of many runs only the failed ones open.
      if (data.window && testOnly) {
        const fired = added.filter((/** @type {any} */ run) => run.root.id !== 'flow');
        for (const run of fired) {
          if (run.status === 'error' || fired.length <= 3) {
            open[`${run.id}/${run.root.id}`] ??= true;
          }
        }
      }
      runs = [...runs, ...added];
      next = body.next;
    } catch (e) {
      failed = /** @type {Error} */ (e).message;
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    if (!data.flow.unreachable) load();
  });

  /** @param {{ errorsOnly?: boolean, testOnly?: boolean }} pick */
  function show(pick) {
    errorsOnly = pick.errorsOnly ?? errorsOnly;
    testOnly = pick.testOnly ?? testOnly;
    load();
  }
</script>

<svelte:head>
  <title>{data.flow.name || 'Flow'} log - Appmixer Sanity Check</title>
</svelte:head>

{#snippet pickButton(
  /** @type {string} */ label,
  /** @type {boolean} */ picked,
  /** @type {() => void} */ pick
)}
  <button
    type="button"
    class="px-2 py-0.5 rounded border {picked
      ? 'bg-background font-medium'
      : 'text-muted-foreground hover:text-foreground'}"
    aria-pressed={picked}
    disabled={loading}
    onclick={pick}>{label}</button
  >
{/snippet}

<div class="space-y-4">
  <div>
    <a href="/ops" class="text-sm text-muted-foreground hover:underline">← Operations</a>
    <div class="flex flex-wrap items-center gap-3">
      <h1 class="text-2xl font-bold">{data.flow.name || data.flowId}</h1>
      {#if data.flow.stage}
        <Badge variant="outline">{data.flow.stage}</Badge>
      {/if}
      {#if data.flow.designer && !data.flow.unreachable}
        <a
          class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          href={data.flow.designer}
          target="_blank"
          rel="noreferrer">designer <ExternalLink size={14} /></a
        >
      {/if}
    </div>
  </div>

  {#if data.flow.unreachable}
    <p class="text-sm text-red-700">
      Flow {data.flowId}: {data.flow.unreachable}
    </p>
    <p class="text-sm text-muted-foreground">
      Read from {data.flow.instanceUrl || 'no instance'}. The instance and the account are set in
      <a class="underline" href="/settings">Settings</a>.
    </p>
  {:else}
    <div class="border rounded-md bg-muted/30 text-xs">
      <div class="flex flex-wrap items-center gap-2 px-3 py-2 border-b">
        {#if data.window}
          {@render pickButton(
            `This test · ${new Date(data.window.from).toLocaleDateString()} ${time(data.window.from)}–${time(data.window.to)}`,
            testOnly,
            () => show({ testOnly: true })
          )}
          {@render pickButton('Whole log', !testOnly, () => show({ testOnly: false }))}
          <span class="w-px h-4 bg-border"></span>
        {/if}
        {@render pickButton('All', !errorsOnly, () => show({ errorsOnly: false }))}
        {@render pickButton('Errors only', errorsOnly, () => show({ errorsOnly: true }))}
        <button
          type="button"
          class="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
          disabled={loading}
          onclick={() => load()}
        >
          <RefreshCw size={12} class={loading ? 'animate-spin' : ''} /> reload
        </button>
      </div>
      {#if failed}
        <div class="px-3 py-2 text-red-700">{failed}</div>
      {:else if loading && !runs.length}
        <div class="px-3 py-2 text-muted-foreground">Loading…</div>
      {:else if !runs.length}
        <div class="px-3 py-2 text-muted-foreground">
          {errorsOnly ? 'No runs with errors.' : 'No runs.'}
        </div>
      {/if}
      <div class="divide-y overflow-x-auto">
        {#each runs as run (run.id)}
          <div class="px-3 py-0.5">
            <RunStep
              {open}
              toggle={(key, value) => (open[key] = value)}
              path={run.id}
              node={run.root}
              {run}
              alone
            />
          </div>
        {/each}
      </div>
      {#if next}
        <button
          type="button"
          class="w-full px-3 py-2 border-t text-left text-muted-foreground hover:text-foreground hover:bg-muted/50"
          disabled={loading}
          onclick={() => load(true)}>{loading ? 'Loading…' : 'Load next…'}</button
        >
      {/if}
    </div>
  {/if}
</div>
