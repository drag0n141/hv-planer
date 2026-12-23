<script lang="ts">
  /** Menu entries that are the same on every page: plan list, areas, sign out, help. */
  import { app } from "./app.svelte";
  import Icon from "./ui/Icon.svelte";

  let { run }: { run: (action: () => void) => void } = $props();
</script>

<h3>HV-Planer</h3>
{#each app.areas as a (a.name)}
  <button aria-current={app.route.name === a.name ? "page" : undefined} onclick={() => run(() => app.openArea(a))}><Icon name={a.icon} />{a.label}</button>
{/each}
<button aria-current={app.route.name === "plans" ? "page" : undefined} onclick={() => run(() => app.route.name !== "plans" && app.go("/"))}><Icon name="list" />Alle Pläne</button>
<button onclick={() => run(() => app.logout())}><Icon name="logout" />Abmelden</button>
<hr />
<button onclick={() => run(() => (app.info = "help"))}><Icon name="help" />Hilfe / Anleitung</button>
<button onclick={() => run(() => (app.info = "about"))}><Icon name="info" />Über</button>
