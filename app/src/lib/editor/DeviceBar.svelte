<script lang="ts">
  /** Phones and tablets: compact bar for the selected device, so the cabinet stays visible while editing. */
  import { positionText } from "../domain/plan";
  import type { Device } from "../domain/types";
  import Button from "../ui/Button.svelte";
  import { editor } from "./editor.svelte";

  let { device }: { device: Device } = $props();
  const def = $derived(editor.wiring.def(device));
</script>

<section class="bar no-print" aria-label="Gewähltes Gerät">
  <header>
    <b class="truncate">{device.label || def.label}</b>
    <span class="hint truncate grow">{device.label ? `${def.label} · ` : ""}{positionText(device, def)}</span>
    <Button variant="ghost" icon="close" iconOnly label="Auswahl aufheben" onclick={() => editor.select(null)} />
  </header>
  <div class="actions">
    <Button variant="primary" label="Verschieben" onclick={() => editor.startMoving()} />
    <Button label="←" aria-label="Einen Schritt nach links" disabled={!editor.canNudge(-1)} onclick={() => editor.nudge(-1)} />
    <Button label="→" aria-label="Einen Schritt nach rechts" disabled={!editor.canNudge(1)} onclick={() => editor.nudge(1)} />
    <Button icon="copy" iconOnly label="Duplizieren" onclick={() => editor.duplicateSelected()} />
    <Button icon="trash" iconOnly label="Löschen" onclick={() => editor.removeSelected()} />
    <Button icon="edit" iconOnly label="Eigenschaften" onclick={() => editor.openSheet()} />
  </div>
</section>

<style>
  .bar {
    display: none;
  }
  @media (max-width: 1099px) {
    .bar {
      position: absolute;
      inset: auto 0 0;
      z-index: 5;
      display: grid;
      gap: var(--s1);
      padding: var(--s1) var(--s3) calc(var(--s3) + env(safe-area-inset-bottom));
      border-radius: var(--radius-lg) var(--radius-lg) 0 0;
      background: var(--surface);
      box-shadow: var(--shadow);
    }
  }
  /* Tablet: floating card that fills the width up to the zoom buttons */
  @media (min-width: 700px) and (max-width: 1099px) {
    .bar {
      inset: auto calc(var(--tap) + 2 * var(--s1) + 2 * var(--s3)) calc(var(--s3) + env(safe-area-inset-bottom)) var(--s3);
      padding-bottom: var(--s3);
      border-radius: var(--radius-lg);
    }
  }
  header,
  .actions {
    display: flex;
    align-items: center;
    gap: var(--s2);
    min-width: 0;
  }
  header b {
    max-width: 55%;
  }
  .actions :global(.btn) {
    min-width: var(--tap);
    padding: 0;
  }
  .actions :global(.btn:first-child) {
    flex: 1;
  }
  /* Wider screens: all buttons share the width */
  @media (min-width: 700px) {
    .actions :global(.btn) {
      flex: 1;
    }
    .actions :global(.btn:first-child) {
      flex: 2;
    }
  }
</style>
