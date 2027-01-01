<script lang="ts">
  /** Icon from the library, in the text colour. */
  import { iconLabel } from "../domain/icons";
  import type { DeviceIcon } from "../domain/types";

  let { icon, size = 20, named = false }: { icon: DeviceIcon; size?: number; /** Read out and shown as tooltip. */ named?: boolean } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" role={named ? "img" : undefined} aria-label={named ? iconLabel(icon.name) : undefined} aria-hidden={named ? undefined : "true"}>
  {#if named}<title>{iconLabel(icon.name)}</title>{/if}
  <path d={icon.path} />
</svg>

<style>
  svg {
    flex: none;
    display: inline-block;
    vertical-align: middle;
  }
</style>
