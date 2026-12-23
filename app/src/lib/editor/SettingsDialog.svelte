<script lang="ts">
  /** All settings of the open plan and of its view in one place. */
  import { balancePhases, count } from "../domain/plan";
  import Button from "../ui/Button.svelte";
  import Dialog from "../ui/Dialog.svelte";
  import { feedback } from "../ui/feedback.svelte";
  import { editor } from "./editor.svelte";

  type Props = { open: boolean; onclose: () => void; onboard: () => void; onsources: () => void };
  let { open, onclose, onboard, onsources }: Props = $props();

  const edit = $derived(editor.editing && editor.canEdit);
  const board = $derived(editor.plan.board);
  const sources = $derived(editor.plan.sources);

  // Toasts and the confirmation belong to the page, so these actions close the dialog first.
  function balance() {
    onclose();
    if (editor.commit(balancePhases(editor.plan))) feedback.toast("Abgangsschienen auf L1 / L3 / L2 rotierend verteilt.");
  }

  async function clearPlan() {
    onclose();
    if (await feedback.confirm("Plan leeren", "Alle Geräte, Quellen und Stromschienen dieses Plans entfernen? Name und Schrankgröße bleiben; mit „Rückgängig“ lässt es sich zurückholen.", { confirmLabel: "Leeren", danger: true })) editor.clear();
  }
</script>

<Dialog {open} title="Einstellungen" {onclose}>
  <div class="settings">
    {#if editor.canEdit && !edit}
      <div class="note">
        <span class="grow">Der Plan ist im Ansichtsmodus. Zum Ändern der Planeinstellungen Bearbeiten einschalten.</span>
        <Button icon="edit" label="Bearbeiten" onclick={() => (editor.editing = true)} />
      </div>
    {/if}
    <section>
      <h3>Dieser Plan</h3>
      <div class="item">
        <div class="grow"><b>Schrankgröße</b><p class="hint">{count(board.fields, "Feld", "Felder")} · {count(board.rows, "Reihe", "Reihen")} je Feld · {board.te} TE je Reihe</p></div>
        {#if edit}<Button label="Ändern …" aria-label="Schrankgröße ändern" onclick={onboard} />{/if}
      </div>
      <div class="item">
        <div class="grow"><b>Externe Quellen</b><p class="hint">{sources.map((s) => s.label).join(", ") || "Noch keine Quelle angelegt"}</p></div>
        <Button label={edit ? "Ändern …" : "Ansehen …"} aria-label={edit ? "Externe Quellen ändern" : "Externe Quellen ansehen"} onclick={onsources} />
      </div>
      {#if edit}
        <div class="item">
          <div class="grow"><b>Phasen automatisch ausgleichen</b><p class="hint">Verteilt die Startphasen der Reihen reihum auf L1, L3 und L2</p></div>
          <Button label="Ausgleichen" aria-label="Phasen automatisch ausgleichen" onclick={balance} />
        </div>
        <div class="item">
          <div class="grow"><b>Plan leeren</b><p class="hint">Entfernt alle Geräte, Quellen und Stromschienen</p></div>
          <Button variant="danger" label="Leeren …" aria-label="Plan leeren" onclick={clearPlan} />
        </div>
      {/if}
    </section>
    <section>
      <h3>Ansicht in diesem Browser</h3>
      <label class="check"><input type="checkbox" checked={editor.autoJump} onchange={(e) => editor.setAutoJump(e.currentTarget.checked)} /> Zur Auswahl springen</label>
      <label class="check"><input type="checkbox" checked={editor.showDetail} onchange={(e) => editor.setShowDetail(e.currentTarget.checked)} /> Detailansicht der Hutschiene beim Bearbeiten</label>
    </section>
  </div>
  {#snippet footer()}<Button variant="primary" label="Fertig" onclick={onclose} />{/snippet}
</Dialog>

<style>
  .settings {
    display: grid;
    gap: var(--s5);
  }
  .item,
  .note {
    display: flex;
    align-items: center;
    gap: var(--s3);
    padding: var(--s3) 0;
  }
  .item {
    border-bottom: 1px solid var(--border);
  }
  .item:last-child {
    border-bottom: 0;
  }
  .note {
    padding: var(--s3);
    border-radius: var(--radius);
    background: var(--info-soft);
    color: var(--info);
    font-size: var(--fs-sm);
  }
</style>
