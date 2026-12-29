<script>
  import { Badge } from '$lib/components/ui/badge';
  import Chevron from '$lib/components/ops/Chevron.svelte';
  import { ago } from '$lib/components/ops/automation-state.js';

  let { data } = $props();

  const research = $derived(data.data);
  // Candidates whose details (why now, test account) are open, keyed "<batch>:<rank>"
  /** @type {Record<string, boolean>} */
  let researchOpen = $state({});
  // Earlier weekend batches that are unfolded, by batch id
  /** @type {Record<string, boolean>} */
  let researchWeekOpen = $state({});
</script>

<svelte:head>
  <title>Connector research - Appmixer Sanity Check</title>
</svelte:head>

{#snippet researchCandidates(/** @type {any} */ batch)}
  <div class="border rounded-lg divide-y">
    {#each batch.candidates as c (c.rank)}
      <div class="p-3 space-y-1">
        <div class="flex items-center gap-3">
          <button
            type="button"
            class="text-muted-foreground hover:text-foreground"
            aria-label="Details of {c.name}"
            aria-expanded={!!researchOpen[`${batch.id}:${c.rank}`]}
            onclick={() =>
              (researchOpen[`${batch.id}:${c.rank}`] = !researchOpen[`${batch.id}:${c.rank}`])}
          >
            <Chevron open={!!researchOpen[`${batch.id}:${c.rank}`]} />
          </button>
          <span class="w-5 text-right text-xs tabular-nums text-muted-foreground">{c.rank}</span>
          {#if c.website}
            <a class="font-medium hover:underline" href={c.website} target="_blank" rel="noreferrer"
              >{c.name}</a
            >
          {:else}
            <span class="font-medium">{c.name}</span>
          {/if}
          <span class="text-xs text-muted-foreground">{c.category} · {c.auth}</span>
          <span class="text-xs tabular-nums text-muted-foreground" title="Score out of 100"
            >score {c.score ?? '–'}</span
          >
          <span class="ml-auto flex items-center gap-2 text-xs">
            {#if c.status === 'filed'}
              {#if c.issueUrl}
                <a
                  class="px-2 py-0.5 rounded bg-green-100 text-green-800 hover:underline"
                  href={c.issueUrl}
                  target="_blank"
                  rel="noreferrer">issue #{c.issue}</a
                >
              {:else}
                <span class="px-2 py-0.5 rounded bg-green-100 text-green-800">passed</span>
              {/if}
            {:else if c.status === 'rejected'}
              <span class="px-2 py-0.5 rounded bg-red-100 text-red-800">turned down</span>
            {:else if c.reserve}
              <span class="px-2 py-0.5 rounded bg-muted text-muted-foreground">substitute</span>
            {:else}
              <span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800">waiting</span>
            {/if}
          </span>
        </div>
        {#if c.status === 'rejected' && c.reason}
          <div class="pl-14 text-xs text-red-700">{c.reason}</div>
        {/if}
        {#if researchOpen[`${batch.id}:${c.rank}`]}
          <div class="pl-14 space-y-1 text-sm text-muted-foreground">
            {#if c.whatItDoes}<p>{c.whatItDoes}</p>{/if}
            {#if c.whyNow}<p><span class="text-foreground">Why now:</span> {c.whyNow}</p>{/if}
            {#if c.account}
              <p><span class="text-foreground">Test account:</span> {c.account}</p>
            {/if}
            <p class="text-xs">
              {#if c.apiDocsUrl}
                <a class="underline" href={c.apiDocsUrl} target="_blank" rel="noreferrer"
                  >API docs</a
                > ·
              {/if}
              ranked with score {c.rankScore ?? '–'}, confidence {c.confidence ?? '–'}
              {#if c.researchedAt}· researched {ago(c.researchedAt)}{/if}
            </p>
          </div>
        {/if}
      </div>
    {/each}
  </div>
{/snippet}

<!-- The current weekend batch, earlier weeks below -->
<div class="space-y-3">
  <a href="/ops" class="text-sm text-muted-foreground hover:underline">← Operations</a>
  <div class="flex items-baseline justify-between gap-4">
    <div class="flex items-baseline gap-3">
      <h1 class="text-2xl font-bold">Connector research</h1>
      {#if research?.dry}
        <Badge variant="outline">dry run copy</Badge>
      {/if}
    </div>
    <span class="text-xs text-muted-foreground">
      ranking Friday 12:00 · candidates researched Sat–Mon at 0, 5, 10, 15 and 20 h
    </span>
  </div>
  {#if data.error}
    <div class="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">
      {data.error}
    </div>
  {:else if research?.batch}
    {@const batch = research.batch}
    <div class="text-sm">
      Batch <span class="font-medium">{batch.id}</span> ·
      <span class="font-medium">{batch.filed} of {research.size} issues</span>
      {#if batch.rejected}· {batch.rejected} turned down{/if}
      {#if batch.pending}· {batch.pending} waiting{/if}
      · research ${batch.cost.toFixed(2)}
    </div>
    {@render researchCandidates(batch)}
    {#if research.history?.length}
      <div class="space-y-1">
        <div class="text-sm font-medium pt-2">Earlier weeks</div>
        <div class="border rounded-lg divide-y">
          {#each research.history as week (week.id)}
            <div>
              <button
                type="button"
                class="w-full flex items-center gap-3 p-3 text-left text-sm hover:bg-muted/50"
                aria-expanded={!!researchWeekOpen[week.id]}
                onclick={() => (researchWeekOpen[week.id] = !researchWeekOpen[week.id])}
              >
                <span class="text-muted-foreground"
                  ><Chevron open={!!researchWeekOpen[week.id]} /></span
                >
                <span class="font-medium tabular-nums">{week.id}</span>
                <span>
                  {week.filed} of {research.size} issues<span class="text-muted-foreground"
                    >{#if week.rejected}
                      · {week.rejected} turned down{/if}{#if week.pending}
                      · {week.pending} not reached{/if} · research ${week.cost.toFixed(2)}</span
                  >
                </span>
                <span class="ml-auto truncate text-xs text-muted-foreground">
                  {week.candidates
                    .filter((/** @type {any} */ c) => c.status === 'filed')
                    .map((/** @type {any} */ c) => c.name)
                    .join(', ')}
                </span>
              </button>
              {#if researchWeekOpen[week.id]}
                <div class="px-3 pb-3">{@render researchCandidates(week)}</div>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {/if}
  {:else}
    <div class="text-sm text-muted-foreground">
      No batch yet. The first ranking is created on Friday at 12:00; its candidates show up here.
    </div>
  {/if}
  {#if research?.signals}
    <div class="text-xs text-muted-foreground">
      Signal collection (daily 3:00): {research.signals.days}
      {research.signals.days === 1 ? 'day' : 'days'} stored{#if research.signals.latest}, latest
        {research.signals.latest.day} with {research.signals.latest.count} signals from
        {research.signals.latest.feedsOk ?? '?'}/{research.signals.latest.feedsTotal ?? '?'} feeds{/if}
    </div>
  {/if}
</div>
