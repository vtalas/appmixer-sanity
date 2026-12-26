<script>
  import { ExternalLink, ScrollText, X } from 'lucide-svelte';
  import { Badge } from '$lib/components/ui/badge';
  import FlowRuns from './FlowRuns.svelte';
  import {
    ago,
    automationState,
    ERROR_WINDOWS,
    periodMs,
    recentErrors
  } from './automation-state.js';

  /**
   * Our own Appmixer flows: the ones that need a person first, the rest by group.
   * @type {{
   *   automations: any,
   *   error: string | null,
   *   errorWindowKey: string,
   *   pickErrorWindow: (key: string) => void
   * }}
   */
  let { automations, error, errorWindowKey, pickErrorWindow } = $props();

  // Two flows have more to show than their runs; their own pages, by flow id
  const REPORTS = /** @type {Record<string, { href: string, label: string }>} */ ({
    'cdd205ce-139d-40f3-82b3-cf18945b5c62': { href: '/ops/research', label: 'candidates' },
    '52230d0f-5c9d-4097-9996-a48dc48a3bb3': { href: '/ops/completeness', label: 'queue' }
  });
  /** An error newer than this is marked new */
  const NEW_MS = 3600e3;

  const errorWindow = $derived(
    ERROR_WINDOWS.find((w) => w.key === errorWindowKey) || ERROR_WINDOWS[1]
  );

  const RANK = { stopped: 0, silent: 1, errors: 2, outdated: 3, ok: 4 };
  const rows = $derived(
    (automations?.flows || [])
      .map((/** @type {any} */ flow) => ({
        flow,
        state: automationState(flow, recentErrors(flow, errorWindow.key))
      }))
      .sort(
        (/** @type {any} */ a, /** @type {any} */ b) =>
          RANK[/** @type {keyof typeof RANK} */ (a.state.key)] -
          RANK[/** @type {keyof typeof RANK} */ (b.state.key)]
      )
  );
  const sections = $derived.by(() => {
    const attention = rows.filter((/** @type {any} */ r) => r.state.key !== 'ok');
    /** @type {Map<string, any[]>} */
    const groups = new Map();
    for (const row of rows.filter((/** @type {any} */ r) => r.state.key === 'ok')) {
      const group = row.flow.group || 'other';
      groups.set(group, [...(groups.get(group) || []), row]);
    }
    return [
      ...(attention.length ? [{ title: 'Needs attention', rows: attention }] : []),
      ...[...groups]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([title, rows]) => ({ title, rows }))
    ];
  });

  const LOOK = {
    stopped: { border: 'border-red-500', badge: 'text-red-700 bg-red-50' },
    silent: { border: 'border-red-500', badge: 'text-red-700 bg-red-50' },
    errors: { border: 'border-amber-400', badge: 'text-amber-800 bg-amber-50' },
    outdated: { border: 'border-amber-400', badge: 'text-amber-800 bg-amber-50' },
    ok: { border: 'border-green-400', badge: 'text-green-700' }
  };

  /** Flows whose runs are open, with what they show: every run or the failed ones */
  /** @type {Record<string, 'all' | 'errors'>} */
  let open = $state({});
  /** @param {string} flowId @param {'all' | 'errors'} what */
  function toggle(flowId, what) {
    if (open[flowId] === what) delete open[flowId];
    else open[flowId] = what;
  }

  /**
   * Whether a day of the error histogram reaches into the picked window.
   * @param {string} day - YYYY-MM-DD, in UTC
   */
  const dayInWindow = (day) =>
    Date.parse(`${day}T00:00:00Z`) + 24 * 3600e3 > Date.now() - errorWindow.ms;
  /** @param {{ count: number }[]} buckets */
  const highest = (buckets) => Math.max(1, ...buckets.map((b) => b.count));
</script>

{#snippet errorsOf(/** @type {any} */ flow)}
  {@const recent = recentErrors(flow, errorWindow.key)}
  {@const older = recentErrors(flow, '7d') - recent}
  {@const last = flow.errors.last}
  {#if recent || older}
    <span
      class="inline-flex items-end gap-0.5 h-4"
      title="errors per day, last 7 days; grey: before the last {errorWindow.label}"
    >
      {#each flow.errors.buckets as bucket (bucket.day)}
        <span
          class="w-1.5 rounded-sm {bucket.count && dayInWindow(bucket.day)
            ? 'bg-red-400'
            : 'bg-muted-foreground/25'}"
          style="height: {Math.max(
            2,
            Math.round((bucket.count / highest(flow.errors.buckets)) * 16)
          )}px"
          title="{bucket.day}: {bucket.count}"
        ></span>
      {/each}
    </span>
  {/if}
  {#if recent}
    {#if last && Date.now() - Date.parse(last.at) <= NEW_MS}
      <span
        class="px-1.5 rounded bg-red-600 text-white text-[10px] font-semibold uppercase"
        title="an error in the last hour">new</span
      >
    {/if}
    <button
      type="button"
      class="text-red-700 underline decoration-dotted hover:decoration-solid"
      onclick={() => toggle(flow.flowId, 'errors')}
      >{recent} error{recent === 1 ? '' : 's'} / {errorWindow.label}</button
    >
  {:else if older}
    <!-- Older ones stay reachable, without drawing the eye -->
    <button
      type="button"
      class="text-muted-foreground/70 underline decoration-dotted hover:text-foreground"
      title={last ? `last in ${last.component}: ${last.message}` : ''}
      onclick={() => toggle(flow.flowId, 'errors')}
      >{older} older error{older === 1 ? '' : 's'}, last {ago(last?.at)}</button
    >
  {/if}
{/snippet}

<section id="automations" class="space-y-3">
  <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
    <div class="flex items-baseline gap-4">
      <h2 class="text-xl font-semibold">Automations</h2>
      {#if automations}
        <span class="flex items-center gap-1 text-xs text-muted-foreground">
          errors in
          {#each ERROR_WINDOWS as w (w.key)}
            <button
              type="button"
              class="px-2 py-0.5 rounded border {w.key === errorWindow.key
                ? 'bg-foreground text-background border-foreground'
                : 'hover:text-foreground'}"
              aria-pressed={w.key === errorWindow.key}
              onclick={() => pickErrorWindow(w.key)}>{w.label}</button
            >
          {/each}
        </span>
      {/if}
    </div>
    {#if automations}
      <span class="text-xs text-muted-foreground">{automations.instanceUrl}</span>
    {/if}
  </div>

  {#if error}
    <div class="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">{error}</div>
  {:else if automations}
    {#if automations.logError}
      <div class="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">
        The log could not be searched ({automations.logError}): errors and silent flows do not show.
      </div>
    {/if}
    {#each sections as section (section.title)}
      <div class="space-y-1">
        <h3 class="text-sm font-medium first-letter:uppercase">
          {section.title}
          <span class="font-normal text-muted-foreground">{section.rows.length}</span>
        </h3>
        <div class="border rounded-lg divide-y">
          {#each section.rows as { flow, state } (flow.flowId)}
            {@const look = LOOK[/** @type {keyof typeof LOOK} */ (state.key)]}
            {@const last = flow.errors?.last}
            <div class="p-3 space-y-2" data-flow={flow.flowId} data-state={state.key}>
              <div class="pl-3 border-l-2 space-y-1 {look.border}">
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <a class="text-sm font-medium hover:underline" href="/ops/flow/{flow.flowId}"
                    >{flow.name}</a
                  >
                  <Badge variant="outline" class={look.badge}>{state.label}</Badge>
                  {#if flow.activityKnown}
                    <span
                      class="text-muted-foreground"
                      title={flow.expectEvery
                        ? `expected at least every ${flow.expectEvery}`
                        : 'waits for something to happen: silence is fine'}
                      >last activity {flow.lastActivity
                        ? ago(flow.lastActivity)
                        : 'over 30d ago'}{flow.expectEvery
                        ? ` · expected every ${flow.expectEvery}`
                        : ''}</span
                    >
                  {/if}
                  {#if flow.errors}{@render errorsOf(flow)}{/if}
                  {#each flow.hooks as hook (hook)}
                    <a class="hover:underline" href="#openclaw">→ OpenClaw hook {hook}</a>
                  {/each}
                  <span class="ml-auto flex items-center gap-3 text-muted-foreground">
                    {#if REPORTS[flow.flowId]}
                      <a class="hover:text-foreground underline" href={REPORTS[flow.flowId].href}
                        >{REPORTS[flow.flowId].label}</a
                      >
                    {/if}
                    {#if flow.stage !== 'no instance'}
                      <button
                        type="button"
                        class="inline-flex items-center gap-1 hover:text-foreground {open[
                          flow.flowId
                        ]
                          ? 'text-foreground font-medium'
                          : ''}"
                        aria-expanded={!!open[flow.flowId]}
                        onclick={() => toggle(flow.flowId, open[flow.flowId] || 'all')}
                      >
                        <ScrollText size={12} /> runs
                      </button>
                    {/if}
                    <a
                      class="inline-flex items-center gap-1 hover:text-foreground"
                      href={flow.designer}
                      target="_blank"
                      rel="noreferrer">designer <ExternalLink size={12} /></a
                    >
                  </span>
                </div>
                {#if state.why}
                  <p class="text-sm {state.key === 'outdated' ? 'text-amber-800' : 'text-red-700'}">
                    {state.why}
                  </p>
                {/if}
                {#if state.key === 'errors' && last}
                  <p class="text-xs text-red-700 truncate" title={last.message}>
                    last {ago(last.at)} in {last.component}: {last.message}
                  </p>
                {/if}
                {#if flow.expectEvery && periodMs(flow.expectEvery) === null}
                  <p class="text-xs text-amber-800">
                    <code>expectEvery</code> “{flow.expectEvery}” is not a period such as 26h:
                    silence goes unnoticed.
                  </p>
                {/if}
                {#if flow.description}
                  <p class="text-xs text-muted-foreground">{flow.description}</p>
                {:else}
                  <p class="text-xs text-amber-800">No description: add one to the flow.</p>
                {/if}
              </div>
              {#if open[flow.flowId]}
                <div class="relative ml-3 max-h-[70vh] overflow-auto">
                  <button
                    type="button"
                    class="absolute right-3 top-2 text-muted-foreground hover:text-foreground"
                    aria-label="Close the runs of {flow.name}"
                    onclick={() => delete open[flow.flowId]}><X size={14} /></button
                  >
                  {#key open[flow.flowId]}
                    <FlowRuns
                      flowId={flow.flowId}
                      startWithErrors={open[flow.flowId] === 'errors'}
                      fadeBefore={Date.now() - errorWindow.ms}
                    />
                  {/key}
                </div>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {:else}
      <p class="text-sm text-muted-foreground">No automation is marked on this instance yet.</p>
    {/each}
    <p class="text-xs text-muted-foreground">
      To list a flow here, give it the custom field <code>category</code> =
      <code>{automations.category}</code>, a <code>group</code>, and for a scheduled flow
      <code>expectEvery</code> (such as <code>26h</code>). An integration needs them on its template
      too.
    </p>
  {/if}
</section>
