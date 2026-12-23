<script lang="ts">
  /** External sources: logical feeds outside the cabinet (take no TE). */
  import { addSource, count, removeSource, renameSource } from "../domain/plan";
  import Button from "../ui/Button.svelte";
  import Dialog from "../ui/Dialog.svelte";
  import { feedback } from "../ui/feedback.svelte";
  import { editor } from "./editor.svelte";

  let { open, onclose }: { open: boolean; onclose: () => void } = $props();
  const edit = $derived(editor.editing && editor.canEdit);
  const uses = (id: string) => editor.plan.devices.filter((d) => Object.values(d.inputs).some((l) => l.from === id)).length;

  async function remove(id: string) {
    if (uses(id) && !(await feedback.confirm("Quelle löschen", "Diese Quelle ist bereits mit Eingängen verknüpft. Quelle und alle Verknüpfungen wirklich löschen?", { confirmLabel: "Löschen", danger: true }))) return;
    editor.commit(removeSource(editor.plan, id));
  }
</script>

<Dialog {open} title="Externe Quellen" {onclose}>
  <div class="stack">
    <p class="muted">Eine Quelle steht für eine Zuleitung von außen, z. B. „HAK / EVU“ oder „Zählerschrank · D02 40 A“. Sie stellt L1, L2, L3, N und PE bereit.</p>
    {#each editor.plan.sources as s (s.id)}
      <div class="row">
        <input class="input grow" value={s.label} disabled={!edit} aria-label="Name der Quelle" oninput={(e) => editor.commit(renameSource(editor.plan, s.id, e.currentTarget.value), `source:${s.id}`)} />
        <span class="hint">{count(uses(s.id), "Gerät", "Geräte")}</span>
        {#if edit}<Button variant="ghost" icon="trash" iconOnly label="Quelle löschen" onclick={() => remove(s.id)} />{/if}
      </div>
    {:else}
      <p class="empty">Noch keine Quelle angelegt.</p>
    {/each}
    {#if edit}
      <div><Button icon="plus" label="Quelle hinzufügen" onclick={() => editor.commit(addSource(editor.plan, editor.plan.sources.length ? "Neue Quelle" : "HAK / EVU").plan)} /></div>
    {/if}
  </div>
  {#snippet footer()}<Button variant="primary" label="Fertig" onclick={onclose} />{/snippet}
</Dialog>
