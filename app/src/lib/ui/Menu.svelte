<script lang="ts">
  /** Drop-down menu in the header bar. Entries are plain buttons, h3 as group titles. */
  import type { Snippet } from "svelte";
  import Button from "./Button.svelte";

  /** `run` closes the menu and then runs the action. */
  let { children }: { children: Snippet<[run: (action: () => void) => void]> } = $props();
  let open = $state(false);

  function run(action: () => void) {
    open = false;
    action();
  }

  // Capture phase: Escape closes only the menu and does not reach the page's shortcuts.
  function onkeydowncapture(e: KeyboardEvent) {
    if (!open || e.key !== "Escape") return;
    e.stopImmediatePropagation();
    open = false;
  }
</script>

<svelte:window {onkeydowncapture} />

<div class="menu-wrap">
  <Button chrome icon="menu" iconOnly label="Menü" aria-expanded={open} onclick={() => (open = !open)} />
  {#if open}
    <button class="backdrop" tabindex="-1" aria-label="Menü schließen" onclick={() => (open = false)}></button>
    <div class="menu">{@render children(run)}</div>
  {/if}
</div>

<style>
  .menu-wrap {
    position: relative;
  }
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
    border: 0;
    background: transparent;
  }
  .menu {
    position: absolute;
    right: 0;
    top: calc(100% + var(--s1));
    z-index: 41;
    display: grid;
    width: max-content;
    min-width: 230px;
    max-width: calc(100vw - 2 * var(--s2));
    max-height: calc(100dvh - 72px);
    padding: var(--s1);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow);
    overflow: auto;
    overscroll-behavior: contain;
  }
  .menu :global(h3) {
    padding: var(--s2) var(--s3) var(--s1);
  }
  .menu :global(button) {
    display: flex;
    align-items: center;
    gap: var(--s3);
    min-height: var(--tap);
    padding: 0 var(--s3);
    border: 0;
    border-radius: 4px;
    background: none;
    text-align: left;
    cursor: pointer;
  }
  .menu :global(button:hover) {
    background: var(--surface-3);
  }
  .menu :global(button[aria-current]) {
    color: var(--accent);
    font-weight: 600;
  }
  .menu :global(hr) {
    width: 100%;
    margin: var(--s1) 0;
    border: 0;
    border-top: 1px solid var(--border);
  }
</style>
