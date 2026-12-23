<script>
  import { ChevronDown, ChevronRight } from 'lucide-svelte';

  /** @type {{ open: boolean }} */
  let { open } = $props();
</script>

{#if open}
  <ChevronDown size={12} class="shrink-0" />
{:else}
  <ChevronRight size={12} class="shrink-0" />
{/if}
