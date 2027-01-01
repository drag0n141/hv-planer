<script lang="ts">
  import { app } from "./lib/app.svelte";
  import AboutDialog from "./lib/editor/AboutDialog.svelte";
  import HelpDialog from "./lib/editor/HelpDialog.svelte";
  import Button from "./lib/ui/Button.svelte";
  import FeedbackHost from "./lib/ui/FeedbackHost.svelte";
  import Admin from "./routes/Admin.svelte";
  import Editor from "./routes/Editor.svelte";
  import Keys from "./routes/Keys.svelte";
  import Plans from "./routes/Plans.svelte";
  import Users from "./routes/Users.svelte";

  let error = $state("");
  let ready = $state(false);
  app.load().then(
    () => (ready = true),
    (e) => (error = e.message),
  );
</script>

{#if app.expired}
  <div class="expired no-print" role="alert">
    <span>Sitzung abgelaufen. Deine Änderungen bleiben hier erhalten.</span>
    <a href="/login?redirect=%2F" target="_blank" rel="noopener">Neu anmelden</a>
    <Button label="Weiter" onclick={() => app.checkSession()} />
  </div>
{/if}

{#if error}
  <div class="empty stack">
    <p>{error}</p>
    <div><Button label="Erneut versuchen" onclick={() => location.reload()} /></div>
  </div>
{:else if !ready}
  <p class="empty">Lade …</p>
{:else}
  {#if app.planId != null}
    <!-- Stays mounted under an area so that view, selection and undo history survive. -->
    <div hidden={app.route.name !== "plan"}>
      {#key app.planId}<Editor id={app.planId} />{/key}
    </div>
  {/if}
  {#if app.route.name === "plans"}
    <Plans />
  {:else if app.route.name === "admin"}
    <Admin />
  {:else if app.route.name === "users"}
    <Users />
  {:else if app.route.name === "keys"}
    <Keys />
  {:else if app.route.name === "notfound"}
    <div class="empty stack">
      <p>Diese Seite gibt es nicht.</p>
      <div><Button label="Zur Planliste" onclick={() => app.go("/")} /></div>
    </div>
  {/if}
{/if}

<HelpDialog open={app.info === "help"} onclose={() => (app.info = null)} />
<AboutDialog open={app.info === "about"} onclose={() => (app.info = null)} />
<FeedbackHost />

<style>
  .expired {
    position: fixed;
    inset: 0 0 auto 0;
    z-index: 90;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: var(--s3);
    padding: var(--s2) var(--s4);
    padding-top: max(var(--s2), env(safe-area-inset-top));
    background: var(--danger);
    color: var(--on-status);
    box-shadow: var(--shadow);
  }
  .expired a {
    color: var(--on-status);
    font-weight: 650;
  }
</style>
