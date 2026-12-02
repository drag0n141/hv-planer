<script lang="ts">
  /** JSON export with a freely chosen file name. */
  import { downloadFile } from "../api";
  import Button from "../ui/Button.svelte";
  import Dialog from "../ui/Dialog.svelte";
  import { editor } from "./editor.svelte";

  let { open, onclose }: { open: boolean; onclose: () => void } = $props();
  let name = $state("");

  $effect(() => {
    if (!open) return;
    const safe = editor.plan.name.trim().replace(/[^a-z0-9äöüß_-]+/gi, "-").replace(/^-+|-+$/g, "");
    name = safe ? `hv-plan-${safe}.json` : "hv-plan.json";
  });

  function save() {
    let file = name.trim().replace(/[\\/:*?"<>|]+/g, "-") || "hv-plan.json";
    if (!/\.json$/i.test(file)) file += ".json";
    downloadFile(file, JSON.stringify(editor.plan, null, 2), "application/json");
    onclose();
  }
</script>

<Dialog {open} title="Als JSON exportieren" size="sm" {onclose}>
  <form class="stack" onsubmit={(e) => { e.preventDefault(); save(); }}>
    <label class="field"><span>Dateiname</span><input class="input" bind:value={name} /></label>
    <p class="hint">Die Datei enthält den kompletten Plan samt verwendeter Gerätedefinitionen und lässt sich über „JSON importieren“ in der Planliste wieder laden.</p>
  </form>
  {#snippet footer()}
    <Button label="Abbrechen" onclick={onclose} />
    <Button variant="primary" icon="download" label="Exportieren" onclick={save} />
  {/snippet}
</Dialog>
