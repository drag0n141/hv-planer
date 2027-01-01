<script lang="ts">
  import Button from "../ui/Button.svelte";
  import Dialog from "../ui/Dialog.svelte";

  let { open, onclose }: { open: boolean; onclose: () => void } = $props();
</script>

<Dialog {open} title="Über den HV-Planer" size="sm" {onclose}>
  <div class="stack">
    <p><b>HV-Planer</b> · Oberfläche Version 2</p>
    <p>Herstellerunabhängige Planungshilfe für Verteilungen: mechanische Belegung, logische Verschaltung, Dokumentation, Stückliste, Logik- und Stromlaufplan.</p>
    <p class="muted">Diese Oberfläche ist neu geschrieben. Funktionsumfang und Arbeitsweise orientieren sich am HV-Planer V6.66, dessen Pläne sich übernehmen lassen.</p>
    <p class="muted">Gerätesymbole: Material Design Icons von Pictogrammers (Apache-Lizenz 2.0).</p>
    <p class="hint">Der HV-Planer führt keine Norm-, Selektivitäts-, Kurzschlussstrom-, Leitungsdimensionierungs- oder Ausführungsprüfung durch. Er dokumentiert die geplante logische Struktur. Die reale Ausführung muss anhand der geltenden Regeln, Herstellerangaben und fachlicher Prüfung erfolgen.</p>
  </div>
  {#snippet footer()}<Button variant="primary" label="Schließen" onclick={onclose} />{/snippet}
</Dialog>
