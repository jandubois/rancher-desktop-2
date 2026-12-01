<!--
  -- SPDX-License-Identifier: Apache-2.0
  -- SPDX-FileCopyrightText: SUSE LLC
  -- SPDX-FileCopyrightText: The Rancher Desktop Authors
  -->

<script lang="ts">
import os from 'os';

import { defineComponent } from 'vue';

/**
 * The right-aligned button row at the bottom of a dialog.  Put the primary
 * button first.  macOS shows the buttons in reverse order, so the primary
 * button is rightmost there and leftmost on the other platforms.
 */
export default defineComponent({
  name: 'dialog-actions',
  data() {
    return { isDarwin: os.platform().startsWith('darwin') };
  },
});
</script>

<template>
  <div
    class="actions"
    :class="{ 'actions-reverse': isDarwin }"
  >
    <slot />
  </div>
</template>

<style lang="scss" scoped>
  .actions {
    display: flex;
    flex-direction: row;
    justify-content: flex-end;
    gap: 0.25rem;
    padding-top: 1rem;
  }

  .actions-reverse {
    justify-content: flex-start;
    flex-direction: row-reverse;
  }
</style>
