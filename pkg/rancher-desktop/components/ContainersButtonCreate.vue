<template>
  <button
    data-testid="create-container-button"
    type="button"
    class="btn btn-xs role-secondary"
    :disabled="containers === null"
    @click="create"
  >
    {{ t('containers.action.create') }}
  </button>
</template>

<script lang="ts">
import { defineComponent } from 'vue';

import { mapTypedActions, mapTypedGetters, mapTypedMutations, mapTypedState } from '@pkg/entry/store';
import type { ContainerCreateDialogOptions } from '@pkg/utils/containerCreateDialog';
import { ipcRenderer } from '@pkg/utils/ipcRenderer';

/**
 * The Containers page's header button. It opens the Create container dialog
 * with the local images and the existing container names from the
 * container-engine store, and requests the container that the dialog
 * returns. The Containers page watches the resources that this button reads.
 */
export default defineComponent({
  name: 'containers-button-create',

  computed: {
    ...mapTypedState('container-engine', ['containers', 'images']),
    ...mapTypedGetters('container-engine', ['currentNamespace']),
  },

  methods: {
    ...mapTypedActions('container-engine', ['containerCreate']),
    ...mapTypedMutations('container-engine', ['SET_ERROR']),
    dialogOptions(): ContainerCreateDialogOptions {
      // Untagged images have an empty repoTag.
      const tags = (this.images ?? []).map(image => image.status?.repoTag).filter(tag => !!tag) as string[];

      return {
        namespace: this.currentNamespace,
        images:    [...new Set(tags)].sort(),
        existing:  (this.containers ?? []).map(container => container.status?.name).filter(name => !!name) as string[],
      };
    },
    async create() {
      try {
        const outcome = await ipcRenderer.invoke('container-create-dialog', this.dialogOptions());

        if (outcome.opened && outcome.result) {
          await this.containerCreate(outcome.result);
        }
      } catch (error) {
        this.SET_ERROR({ source: 'containers', error: error as Error });
      }
    },
  },
});
</script>

<style lang="scss" scoped>

  .btn-xs {
    min-height: 2.25rem;
    max-height: 2.25rem;
    line-height: 0.25rem;
  }

</style>
