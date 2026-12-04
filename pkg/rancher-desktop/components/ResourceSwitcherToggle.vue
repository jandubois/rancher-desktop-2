<!--
  The title row button that opens and closes the resource switcher list on a
  details page.  The route query holds the open state, so the list stays open
  when the user switches to another resource.
-->
<template>
  <button
    v-tooltip="label"
    :aria-label="label"
    :aria-expanded="open ? 'true' : 'false'"
    class="btn role-tool btn-sm resource-switcher-toggle"
    data-testid="resource-switcher-toggle"
    type="button"
    @click="toggle"
  >
    <!-- A window whose sidebar fills in while the list is open. -->
    <svg
      aria-hidden="true"
      fill="none"
      height="16"
      stroke="currentColor"
      viewBox="0 0 20 16"
      width="20"
    >
      <rect
        v-if="open"
        data-testid="resource-switcher-toggle-pane"
        fill="currentColor"
        fill-opacity="0.35"
        height="12.5"
        stroke="none"
        width="5.5"
        x="1.75"
        y="1.75"
      />
      <rect
        height="14.5"
        rx="3"
        stroke-width="1.5"
        width="18.5"
        x="0.75"
        y="0.75"
      />
      <path
        d="M7.25 1v14"
        stroke-width="1.5"
      />
      <path
        d="M3 4.75h2.25M3 7.25h2.25M3 9.75h2.25"
        stroke-linecap="round"
        stroke-width="1.25"
      />
    </svg>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useStore } from 'vuex';

import { isSwitcherOpen, SWITCHER_QUERY } from '@pkg/utils/resourceSwitcher';

defineOptions({ name: 'ResourceSwitcherToggle' });

const route = useRoute();
const router = useRouter();
const store = useStore();

const open = computed(() => isSwitcherOpen(route.query));

const label = computed(() => {
  if (open.value) {
    return store.getters['i18n/t']('resourceSwitcher.hide');
  }
  return store.getters['i18n/t']('resourceSwitcher.show');
});

function toggle() {
  const { [SWITCHER_QUERY]: _, ...query } = route.query;

  router.replace({ ...route, query: open.value ? query : { ...query, [SWITCHER_QUERY]: 'open' } });
}
</script>

<style lang="scss" scoped>
// No taller than the title's line, so the title doesn't move when the
// button appears.  The global .btn-sm min-height and button margin would
// make it taller.  An SVG doesn't have a baseline of its own, so the title
// row puts the SVG's bottom edge on the title's baseline.  The drawing
// reaches the bottom of its viewBox, so its outline rests on the baseline.
.resource-switcher-toggle {
  display: inline-flex;
  align-items: center;
  height: 27px;
  min-height: 0;
  margin: 0;

  // A button keeps focus after a click, and the global focus background
  // would then stay on after the pointer leaves.  So mouse focus doesn't
  // get a background, and only keyboard focus does.
  &:focus {
    outline: none;
    box-shadow: none;
    background: transparent;
  }

  // The role-tool class already gives the hover and open fills, but the
  // focus reset above is more specific and would clear them on a clicked
  // toggle.  Here they come after the reset at the same specificity, so
  // they win, and a clicked toggle still shows that its list is open.
  @include tool-button;

  &:focus-visible {
    background: var(--input-focus-bg);
  }
}
</style>
