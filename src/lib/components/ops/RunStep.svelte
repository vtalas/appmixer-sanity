<script>
  import { Check, RotateCcw, X } from 'lucide-svelte';
  import BlockTools from './BlockTools.svelte';
  import Chevron from './Chevron.svelte';
  import RunStep from './RunStep.svelte';
  import {
    below,
    componentType,
    duration,
    jsonTokens,
    messageBar,
    outcome,
    severityClass,
    statusClass,
    tokenClass,
    when
  } from './run-tree.js';

  /**
   * `open` holds what is expanded in the tree, by path: a component, one of its ports, its data,
   * an entry; the page owns it and changes it in `toggle`. The trigger of a run carries `run`.
   * @type {{ open: Record<string, boolean>, toggle: (key: string, value: boolean) => void, path: string, node: any, run?: any, alone?: boolean }}
   */
  let { open, toggle, path, node, run = null, alone = false } = $props();

  /** Entries shown whole after a double click, by key */
  /** @type {Record<string, boolean>} */
  let wholeText = $state({});

  const key = $derived(`${path}/${node.id}`);
  const dataKey = $derived(`${key}:data`);
  const next = $derived(below(node));
  const expandable = $derived(run || !alone ? next.length > 0 : next.length > 1);
  // A run opens on a click; below it, the way to a failure is already open, and so is a
  // chain that would have followed on the same level
  const expanded = $derived(
    expandable && (open[key] ?? (!run && (node.failing || next.length === 1)))
  );
  const status = $derived(run ? run.status : node.retries ? 'retried' : node.status);
  const text = $derived(run ? run.summary : outcome(node));
</script>

<!-- One component of a run on its row. The trigger is the run's own row and carries `run`.
     A component that set off exactly one other is followed by it on the same level, so a
     chain reads top to bottom; only a component that set off several opens into branches.
     That holds only for a component `alone` where it hangs: of several side by side, each
     opens onto what it set off, so one chain does not run on into the next. -->
<div>
  <div class="flex items-center gap-2 py-1">
    <button
      type="button"
      class="flex-1 min-w-0 flex items-center gap-2 text-left"
      onclick={() =>
        expandable ? toggle(key, !expanded) : toggle(dataKey, !open[dataKey])}
    >
      <Chevron open={expandable ? expanded : !!open[dataKey]} />
      {#if run}
        {@const started = when(run.at)}
        <span
          class="text-muted-foreground whitespace-nowrap"
          title={new Date(run.at).toLocaleString()}
        >
          <span class="text-foreground">{started.day}</span>{started.more
            ? ` · ${started.more}`
            : ''}
        </span>
      {/if}
      <!-- The outcome as an icon: a green check, a red cross, amber for a retry that went through -->
      {#if status === 'ok'}
        <Check size={14} strokeWidth={3} class="shrink-0 text-green-600" aria-label="ok" />
      {:else if status === 'error'}
        <X size={14} strokeWidth={3} class="shrink-0 text-red-600" aria-label="error" />
      {:else if status === 'retried'}
        <RotateCcw
          size={13}
          strokeWidth={2.5}
          class="shrink-0 text-amber-600"
          aria-label="retried"
        />
      {:else}
        <span class="px-1.5 rounded border whitespace-nowrap {statusClass[status]}">{status}</span
        >
      {/if}
      <span
        class="font-medium whitespace-nowrap px-1.5 rounded border border-border/70"
        title={node.type}>{node.label}</span
      >
      {#if node.type}
        <code class="text-muted-foreground whitespace-nowrap">{componentType(node.type)}</code>
      {/if}
      {#if run || !expanded || next.length === 1}
        <!-- Which way it went, where the branches themselves are not on show -->
        {#each (node.ports || []).filter((/** @type {any} */ p) => p.fired) as port (port.name)}
          <code class="px-1.5 rounded border bg-background whitespace-nowrap">{port.name}</code>
        {/each}
      {/if}
      <span
        class="truncate {status === 'error' ? 'text-red-700' : 'text-muted-foreground'}"
        title={text}>{text}</span
      >
    </button>
    {#if run && node.id !== 'flow'}
      <span class="text-muted-foreground whitespace-nowrap">
        {run.steps}
        {run.steps === 1 ? 'step' : 'steps'} · {duration(run.durationMs)}
      </span>
    {/if}
    {#if expandable}
      <button
        type="button"
        class="px-1.5 rounded border whitespace-nowrap {open[dataKey]
          ? 'bg-background text-foreground'
          : 'text-muted-foreground hover:text-foreground'}"
        title="What this component received and sent"
        onclick={() => toggle(dataKey, !open[dataKey])}>data</button
      >
    {/if}
  </div>
  {#if open[dataKey]}
    <div class="ml-5 mb-1 border rounded bg-background divide-y">
      {#if node.messages?.length > 1}
        <!-- Many messages: each input with what the component sent and logged handling it, tied
             together by a bar in the colour of how it ended -->
        {#each node.messages as message (message.id)}
          <div
            class="relative ml-1 my-0.5 border-l-2 {messageBar[message.status] ||
              messageBar.none}"
            title={message.status === 'error'
              ? `${message.error}${message.retries > 1 ? ` · ${message.retries} failed attempts` : ''}`
              : message.retries
                ? `succeeded after ${message.retries} failed attempt${message.retries === 1 ? '' : 's'}`
                : ''}
          >
            {#each [message.input, ...message.entries].filter(Boolean) as entry, i (entry.id)}
              {@render entryRow(entry, message.input ? i > 0 : false)}
            {/each}
          </div>
        {/each}
      {:else}
        {#each node.entries as entry (entry.id)}
          {@render entryRow(entry)}
        {/each}
      {/if}
    </div>
  {/if}
  {#if expanded}
    <div class="ml-[5px] pl-4 border-l">
      {#if next.length === 1}
        <RunStep {open} {toggle} path={key} node={next[0]} alone />
      {:else}
        {@render branches()}
      {/if}
    </div>
  {/if}
</div>
{#if !run && alone && next.length === 1}
  <RunStep {open} {toggle} path={key} node={next[0]} alone />
{/if}

{#snippet entryRow(/** @type {any} */ entry, /** @type {boolean} */ linked = false)}
  {@const entryKey = `${key}#${entry.id}`}
  <div class="px-2 py-1">
    <button
      type="button"
      class="w-full flex items-center gap-2 text-left"
      onclick={() => toggle(entryKey, !open[entryKey])}
    >
      {#if linked}
        <!-- What came of the input on the row above -->
        <span class="text-muted-foreground/70 -mr-1" aria-hidden="true">↳</span>
      {/if}
      <Chevron open={!!open[entryKey]} />
      <span class="text-muted-foreground whitespace-nowrap" title={entry.at}
        >{new Date(entry.at).toLocaleTimeString([], { hourCycle: 'h23' })}</span
      >
      {#if entry.severity !== 'info'}
        <span class="px-1.5 rounded border {severityClass[entry.severity] || severityClass.info}"
          >{entry.severity}</span
        >
      {/if}
      <!-- What the entry is: a message the component received (input), one it sent from
           a port (output), or a line it logged itself (context.log), shown quieter -->
      {#if entry.port}
        <span
          class="px-1.5 rounded border whitespace-nowrap {entry.direction === 'in'
            ? 'bg-sky-50 text-sky-700 border-sky-200'
            : 'bg-emerald-50 text-emerald-700 border-emerald-200'}"
          >{entry.direction === 'in' ? 'input' : 'output'}
          <code>{entry.port}</code></span
        >
      {:else if entry.severity === 'info'}
        <span class="px-1.5 rounded border border-dashed whitespace-nowrap text-muted-foreground/70"
          >log</span
        >
      {/if}
      <span
        class="truncate {entry.severity === 'error'
          ? 'text-red-700'
          : entry.port
            ? 'text-muted-foreground'
            : 'text-muted-foreground/60 italic'}">{entry.summary}</span
      >
    </button>
    {#if open[entryKey]}
      <div class="relative group mt-1 ml-5">
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <pre
          title={wholeText[entryKey] ? 'Double-click to shorten' : 'Double-click to show all'}
          ondblclick={() => (wholeText[entryKey] = !wholeText[entryKey])}
          class="p-2 pr-16 bg-muted/30 border rounded text-[11px] whitespace-pre-wrap break-all {wholeText[
            entryKey
          ]
            ? ''
            : 'max-h-80 overflow-auto'}">{#each jsonTokens(entry.detail) as token}{#if token.kind}<span
                class={tokenClass[token.kind]}>{token.text}</span
              >{:else}{token.text}{/if}{/each}</pre>
        <BlockTools text={entry.detail} bind:whole={wholeText[entryKey]} />
      </div>
    {/if}
  </div>
{/snippet}

<!-- The out ports of a component that set off several others, each with what hangs on it -->
{#snippet branches()}
  {#each node.ports || [] as port (port.name)}
    {@const portKey = `${key}>${port.name}`}
    {@const portOpen = port.children.length > 0 && (open[portKey] ?? true)}
    <div>
      <button
        type="button"
        class="flex items-center gap-2 py-1 text-left"
        disabled={!port.children.length}
        onclick={() => toggle(portKey, !portOpen)}
      >
        {#if port.children.length}
          <Chevron open={portOpen} />
        {:else}
          <span class="w-3 shrink-0"></span>
        {/if}
        <code class="px-1.5 rounded border {port.fired ? 'bg-background' : 'text-muted-foreground'}"
          >{port.name}</code
        >
        <span class="text-muted-foreground">
          {#if port.children.length}
            {port.children.length} {port.children.length === 1 ? 'item' : 'items'}
          {:else}
            {port.fired ? 'nothing connected' : 'nothing'}
          {/if}
        </span>
      </button>
      {#if portOpen}
        <div class="ml-[5px] pl-4 border-l">
          {#each port.children as child (child.id)}
            <RunStep {open} {toggle} path={portKey} node={child} alone={port.children.length === 1} />
          {/each}
        </div>
      {/if}
    </div>
  {/each}
  {#each node.children as child (child.id)}
    <RunStep {open} {toggle} path={key} node={child} alone={node.children.length === 1} />
  {/each}
{/snippet}
