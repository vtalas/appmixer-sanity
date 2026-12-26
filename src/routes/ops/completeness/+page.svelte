<script>
  import Chevron from '$lib/components/ops/Chevron.svelte';
  import { ago } from '$lib/components/ops/automation-state.js';

  let { data } = $props();

  const completeness = $derived(data.data);
  // The whole waiting list and the connectors without a counterpart are folded by default
  let completenessAllWaiting = $state(false);
  let completenessUnmatched = $state(false);
  const COMPLETENESS_WAITING_SHOWN = 10;

  /** @param {string | null | undefined} value - a future time, as "in 5d" */
  function inDays(value) {
    if (!value) return '—';
    const days = Math.ceil((new Date(value).getTime() - Date.now()) / (24 * 3600e3));
    if (isNaN(days)) return '—';
    return days <= 0 ? 'now' : `in ${days}d`;
  }
</script>

<svelte:head>
  <title>Connector completeness - Appmixer Sanity Check</title>
</svelte:head>

<!-- Which existing connectors were compared with the competitors -->
<div class="space-y-3">
  <a href="/ops" class="text-sm text-muted-foreground hover:underline">← Operations</a>
  <div class="flex items-baseline justify-between gap-4">
    <h1 class="text-2xl font-bold">Connector completeness</h1>
    <span class="text-xs text-muted-foreground">
      Mon, Wed, Fri 3:30 · one connector per run · rechecked after {completeness?.recheckDays ??
        120} days, a failed one after {completeness?.retryDays ?? 14} days
    </span>
  </div>
  {#if data.error}
    <div class="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">
      {data.error}
    </div>
  {:else if completeness}
    <div class="text-sm">
      <span class="font-medium"
        >{completeness.total - completeness.waiting.length} of {completeness.total} checked</span
      >
      · {completeness.waiting.length} waiting · {completeness.open} of {completeness.cap} issues open
      {#if completeness.waiting.length}· next
        <span class="font-medium">{completeness.waiting[0].connector}</span>{/if}
      · ${completeness.cost.toFixed(2)} so far
      {#if completeness.lastRun}· last run {ago(completeness.lastRun)}{/if}
    </div>
    {#if completeness.open >= completeness.cap}
      <div class="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">
        Paused: {completeness.open} completeness issues are open, the cap is {completeness.cap}. The
        flow checks the next connector once one of them is built or closed.
      </div>
    {/if}

    <div class="grid gap-4 lg:grid-cols-2">
      <div class="space-y-2">
        <h3 class="text-sm font-medium">Checked</h3>
        <div class="border rounded-lg divide-y">
          {#each completeness.checked as c (c.connector)}
            <div class="p-2 px-3 space-y-0.5">
              <div class="flex items-center gap-3 text-sm">
                <span class="w-6 text-right text-xs tabular-nums text-muted-foreground"
                  >{c.position ?? ''}</span
                >
                <span class="font-medium">{c.connector}</span>
                <span class="text-xs text-muted-foreground" title={c.at}>{ago(c.at)}</span>
                <span class="ml-auto flex items-center gap-2 text-xs">
                  {#if !c.ok}
                    <span
                      class="px-2 py-0.5 rounded bg-red-100 text-red-800"
                      title="The check is retried {inDays(c.dueAt)}"
                      >failed · retry {inDays(c.dueAt)}</span
                    >
                  {:else if c.issue}
                    {@const closed = c.issue.state === 'CLOSED'}
                    {@const rejected = c.issue.stateReason === 'NOT_PLANNED'}
                    {#if !closed && c.issue.status}
                      <span class="text-muted-foreground">{c.issue.status}</span>
                    {/if}
                    <a
                      class="px-2 py-0.5 rounded hover:underline {rejected
                        ? 'bg-red-100 text-red-800'
                        : closed
                          ? 'bg-green-100 text-green-800'
                          : 'bg-blue-100 text-blue-800'}"
                      href={c.issue.url}
                      target="_blank"
                      rel="noreferrer"
                      title={c.issue.title}
                      >#{c.issue.number}
                      {rejected ? 'turned down' : closed ? 'done' : 'open'}</a
                    >
                  {:else if c.complete}
                    <span class="px-2 py-0.5 rounded bg-muted text-muted-foreground"
                      >nothing missing</span
                    >
                  {:else}
                    <span class="px-2 py-0.5 rounded bg-muted text-muted-foreground"
                      >{c.items} items, no issue found</span
                    >
                  {/if}
                </span>
              </div>
              {#if !c.ok && c.reason}
                <div class="pl-9 text-xs text-red-700">{c.reason}</div>
              {/if}
            </div>
          {:else}
            <div class="p-3 text-sm text-muted-foreground">No connector checked yet.</div>
          {/each}
        </div>
      </div>

      <div class="space-y-2">
        <h3 class="text-sm font-medium">
          Waiting, in order
          <span class="font-normal text-xs text-muted-foreground"
            >· biggest gap in component count first</span
          >
        </h3>
        <div class="border rounded-lg divide-y">
          {#each completenessAllWaiting ? completeness.waiting : completeness.waiting.slice(0, COMPLETENESS_WAITING_SHOWN) as w, i (w.connector)}
            <div class="p-2 px-3 flex items-center gap-3 text-sm">
              <span class="w-6 text-right text-xs tabular-nums text-muted-foreground"
                >{w.position}</span
              >
              <span class="font-medium">{w.connector}</span>
              {#if i === 0}
                <span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-xs">next</span>
              {/if}
              {#if w.again}
                <span class="text-xs text-muted-foreground">again</span>
              {/if}
              <span
                class="ml-auto text-xs tabular-nums text-muted-foreground"
                title="Components here and the most at a competitor ({w.competitors.join(', ')})"
                >{w.ours ?? '?'} vs {w.theirs ?? '?'}</span
              >
            </div>
          {:else}
            <div class="p-3 text-sm text-muted-foreground">
              Every connector was checked in the last {completeness.recheckDays} days or has an open issue.
            </div>
          {/each}
        </div>
        {#if completeness.waiting.length > COMPLETENESS_WAITING_SHOWN}
          <button
            type="button"
            class="text-xs text-muted-foreground hover:text-foreground underline"
            onclick={() => (completenessAllWaiting = !completenessAllWaiting)}
            >{completenessAllWaiting
              ? 'Show the first ' + COMPLETENESS_WAITING_SHOWN
              : 'Show all ' + completeness.waiting.length}</button
          >
        {/if}
      </div>
    </div>

    <div class="text-xs text-muted-foreground space-y-1">
      <button
        type="button"
        class="flex items-center gap-1 hover:text-foreground"
        aria-expanded={completenessUnmatched}
        onclick={() => (completenessUnmatched = !completenessUnmatched)}
      >
        <Chevron open={completenessUnmatched} />
        {completeness.unmatched.length} connectors are never compared: no counterpart at Pipedream, Activepieces,
        n8n or Prismatic
      </button>
      {#if completenessUnmatched}
        <p class="pl-4">{completeness.unmatched.join(', ')}</p>
      {/if}
      {#if completeness.scoreboardAt}
        <p>
          Order from the scoreboard of {new Date(completeness.scoreboardAt).toLocaleDateString()}: a
          connector added later is not in the queue until the flow is regenerated.
        </p>
      {/if}
    </div>
  {/if}
</div>
