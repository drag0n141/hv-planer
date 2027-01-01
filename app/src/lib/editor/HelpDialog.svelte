<script lang="ts">
  /** Kurzanleitung. */
  import Button from "../ui/Button.svelte";
  import Dialog from "../ui/Dialog.svelte";

  let { open, onclose }: { open: boolean; onclose: () => void } = $props();
</script>

<Dialog {open} title="Hilfe" size="lg" {onclose}>
  <div class="help">
    <section>
      <h3>Ansehen und Bearbeiten</h3>
      <p>Im Modus <b>Ansehen</b> zeigt ein Tipp auf ein Gerät, woher es gespeist wird und was es versorgt. Die Suche findet Bezeichnungen, Gerätenamen und RCD-Gruppen. Zum Ändern oben <b>Bearbeiten</b> einschalten.</p>
    </section>
    <section>
      <h3>Einstellungen und Gerätekatalog</h3>
      <p>Die <b>Einstellungen</b> des Plans und den <b>Gerätekatalog</b> (für Administratoren) öffnest du oben in der Kopfzeile, am Handy über das Menü. Der Plan bleibt dabei offen: „Zum Plan“ führt an dieselbe Stelle zurück.</p>
    </section>
    <section>
      <h3>Schrank aufbauen</h3>
      <ol>
        <li>Unter <b>Einstellungen → Schrankgröße</b> Felder, Reihen und TE je Reihe festlegen.</li>
        <li>Gerät in der Palette wählen und auf eine Reihe klicken. TE-Geräte rasten auf ganze TE, Reihenklemmen auf 0,1 mm und an Nachbarkanten. Ist die Stelle belegt, rücken die Geräte rechts davon nach.</li>
        <li>Gerät anklicken, um Bezeichnung, technische Angabe, Status (Bestand/Neu), Breite (TE in halben Schritten oder mm), Phase und RCD-Gruppe zu ändern. Die Bezeichnung lässt sich auch direkt in der Liste eintragen.</li>
        <li>Mit <b>Symbol</b> zeigst du am Gerät, was es versorgt, z. B. Licht, Steckdose oder Herd. Die Symbolbibliothek lässt sich auf Deutsch und Englisch durchsuchen; die Suche im Plan findet die Geräte auch über ihr Symbol.</li>
        <li>Verschieben: mit der Maus ziehen, am Touchscreen lange drücken und ziehen; am Rand scrollt der Schrank mit. Am Handy und Tablet geht es auch per Antippen: Gerät wählen, <b>Verschieben</b> und dann die neue Position antippen. Bei mehreren Feldern wechselst du am Handy mit einem Wisch oder den Feldknöpfen über dem Schrank; beim Ziehen hältst du das Gerät kurz an den Seitenrand oder auf einen Feldknopf. Die Pfeiltasten rücken um einen Rasterschritt.</li>
      </ol>
    </section>
    <section>
      <h3>Stromschienen und Phasen</h3>
      <p>In der Kopfzeile jeder Reihe stellst du die Stromschiene ein (keine, 1-phasig, 3-phasig), wechselst die Startphase und tauschst die Reihe mit ↑/↓ nach oben oder unten. Nur eine eingestellte Schiene legt Phasen fest; eine reine Hutschiene nicht. Sitzt links ein RCD 4P, Hauptschalter oder Umschalter, folgt die Schiene dessen tatsächlicher Phasenfolge – auch wenn sie bewusst verdreht eingespeist wird. <b>Phasen automatisch ausgleichen</b> verteilt die Startphasen reihum (L1, L3, L2).</p>
      <p>Eine <b>RCD-Gruppe</b> (z. B. „A“) trägst du am RCD ein. Alle Geräte dahinter übernehmen sie automatisch; Logikplan und Stromlaufplan gliedern sich danach.</p>
    </section>
    <section>
      <h3>Verdrahtung</h3>
      <p>Externe Zuleitungen legst du unter <b>Einstellungen → Externe Quellen</b> an. In den Eigenschaften eines Geräts wählst du je Eingang die Quelle oder verbindest alle Eingänge auf einmal. Unter „Abgänge“ lassen sich Ziele direkt anhängen; bei Abzweigklemmen ein kompletter Abgang in einem Schritt. Ausgänge mit falscher Phase oder ohne freien Platz sind gesperrt. N und PE werden unabhängig vom Außenleiter geführt.</p>
    </section>
    <section>
      <h3>Auswertungen</h3>
      <p><b>Liste</b> zeigt alle Geräte nach Feld, Reihe und Position. <b>Logikplan</b> zeigt je RCD-Gruppe die Pfade bis zum Endgerät (oder den Einspeisebaum ab der Quelle), <b>Stromlaufplan</b> je RCD ein Blatt mit Schaltzeichen und getrenntem L, N und PE. Die <b>Detailansicht</b> unter dem Schrank zeigt die gewählte Reihe vergrößert mit TE-Lineal. <b>Stückliste</b> fasst gleiche Geräte zusammen und exportiert CSV. <b>Prüfung</b> meldet offene Klemmen, ungültige Verweise und ungenutzte Abgänge. Jede Ansicht lässt sich über das Menü drucken.</p>
    </section>
    <section>
      <h3>Tastatur</h3>
      <dl>
        <dt>Strg+Z / Strg+Y</dt><dd>Rückgängig / Wiederholen</dd>
        <dt>Strg+D</dt><dd>Gerät duplizieren</dd>
        <dt>Entf</dt><dd>Gerät löschen</dd>
        <dt>← →</dt><dd>Gerät im Schrank verschieben</dd>
        <dt>Strg+S</dt><dd>Sofort speichern (sonst automatisch)</dd>
        <dt>Esc</dt><dd>Platzieren beenden, Auswahl aufheben</dd>
        <dt>Enter / Leertaste</dt><dd>Gerät, Reihe oder Schaltzeichen aktivieren</dd>
        <dt>Strg+Mausrad</dt><dd>Zoomen; Mausrad allein verschiebt die Ansicht</dd>
      </dl>
    </section>
    <p class="hint">Der HV-Planer dokumentiert Platzbedarf und logische Zuordnung. Er prüft weder Normkonformität noch Selektivität, Kurzschlussstrom, Leitungsquerschnitte oder Abschaltbedingungen und ersetzt keine fachliche Prüfung.</p>
  </div>
  {#snippet footer()}<Button variant="primary" label="Schließen" onclick={onclose} />{/snippet}
</Dialog>

<style>
  .help {
    display: grid;
    gap: var(--s4);
    max-width: 70ch;
  }
  section {
    display: grid;
    gap: var(--s2);
  }
  ol {
    display: grid;
    gap: var(--s1);
    margin: 0;
    padding-left: 1.3em;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: var(--s1) var(--s4);
    margin: 0;
  }
  dt {
    font-family: var(--mono);
    font-size: var(--fs-sm);
    white-space: nowrap;
  }
  dd {
    margin: 0;
  }
</style>
