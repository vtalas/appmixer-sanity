<script>
  import { Check, Copy, Maximize2, Minimize2 } from 'lucide-svelte';

  /** @type {{ text: string, whole?: boolean }} */
  let { text, whole = $bindable() } = $props();

  /** The text was just copied: the copy icon turns into a check for a moment */
  let copied = $state(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      /* the browser refused the clipboard */
    }
  }
</script>

<!-- The icons in the top right corner of a text block: show it whole (or cut it again), copy it -->
<div
  class="absolute top-1 right-1 flex gap-0.5 opacity-60 group-hover:opacity-100 transition-opacity"
>
  <button
    type="button"
    class="p-1 rounded border bg-background text-muted-foreground hover:text-foreground"
    title={whole
      ? 'Shorten (or double-click the text)'
      : 'Show all (or double-click the text)'}
    aria-label={whole ? 'Shorten' : 'Show all'}
    onclick={() => (whole = !whole)}
  >
    {#if whole}<Minimize2 size={12} />{:else}<Maximize2 size={12} />{/if}
  </button>
  <button
    type="button"
    class="p-1 rounded border bg-background {copied
      ? 'text-green-600'
      : 'text-muted-foreground hover:text-foreground'}"
    title={copied ? 'Copied' : 'Copy'}
    aria-label="Copy"
    onclick={() => copy()}
  >
    {#if copied}<Check size={12} />{:else}<Copy size={12} />{/if}
  </button>
</div>
