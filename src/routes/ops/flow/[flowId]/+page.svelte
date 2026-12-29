<script>
  import { ExternalLink } from 'lucide-svelte';
  import { Badge } from '$lib/components/ui/badge';
  import FlowRuns from '$lib/components/ops/FlowRuns.svelte';

  let { data } = $props();
</script>

<svelte:head>
  <title>{data.flow.name || 'Flow'} log - Appmixer Sanity Check</title>
</svelte:head>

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
    {#if data.flow.description}
      <p class="max-w-3xl text-sm text-muted-foreground">{data.flow.description}</p>
    {/if}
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
    {#key data.flowId}
      <FlowRuns flowId={data.flowId} window={data.window} />
    {/key}
  {/if}
</div>
