<template>
  <button
    data-testid="create-virtual-machine-button"
    type="button"
    class="btn btn-xs role-secondary"
    :disabled="!templateNames.all.length"
    @click="create"
  >
    {{ t('virtualMachines.action.create') }}
  </button>
</template>

<script lang="ts">
import os from 'os';

import { defineComponent } from 'vue';

import { mapTypedActions, mapTypedMutations, mapTypedState } from '@pkg/entry/store';
import { ipcRenderer } from '@pkg/utils/ipcRenderer';
import { limaTemplateNames } from '@pkg/utils/limaTemplates';
import { limaVMSizes } from '@pkg/utils/limaVMSizes';
import parseQuantity from '@pkg/utils/parseQuantity';
import { userNamespaces, type VMCreateDialogOptions } from '@pkg/utils/vmCreateDialog';

const gigaScale = 2 ** 30;

/**
 * The Virtual Machines page's header button. It opens the Create VM dialog
 * with what the form needs from the rdd store, and creates the VM that the
 * dialog returns. The Virtual Machines page watches the resources that this
 * button reads.
 */
export default defineComponent({
  name: 'virtual-machines-button-create',

  computed: {
    ...mapTypedState('rdd', ['hostInfos', 'limaTemplates', 'limaVMs', 'namespaces']),
    templateNames(): VMCreateDialogOptions['templates'] {
      const configMaps = this.limaTemplates ?? [];

      return { curated: limaTemplateNames(configMaps, false), all: limaTemplateNames(configMaps, true) };
    },
  },

  methods: {
    ...mapTypedActions('rdd', ['limaVMCreate', 'limaVMTemplateDraftDelete']),
    ...mapTypedMutations('rdd', ['SET_ERROR']),
    dialogOptions(): VMCreateDialogOptions {
      // The same host maximums as the Preferences hardware sliders.
      const hostInfo = this.hostInfos?.[0];
      const memoryInBytes = parseQuantity(hostInfo?.status?.memory) || 2 * gigaScale;

      return {
        templates:            this.templateNames,
        existing:             (this.limaVMs ?? []).map(vm => `${ vm.metadata?.namespace }/${ vm.metadata?.name }`),
        namespaces:           userNamespaces((this.namespaces ?? []).map(namespace => namespace.metadata?.name ?? '').filter(name => name)),
        hostCpus:             hostInfo?.status?.cpus || 1,
        hostMemoryGiB:        Math.floor(memoryInBytes / gigaScale),
        otherVirtualMachines: limaVMSizes(this.limaVMs ?? []),
        // Lima's WSL2 driver cannot set a VM's CPUs, memory or disk size.
        supportsSizes:        os.platform() !== 'win32',
      };
    },
    async create() {
      try {
        const outcome = await ipcRenderer.invoke('vm-create-dialog', this.dialogOptions());

        if (!outcome.opened) {
          // The click only focused the open dialog, which still uses its draft.
          return;
        }
        // Delete the draft before creating the VM.  limaVMCreate names a VM's
        // template ConfigMap after the VM, in the VM's namespace.  So a VM
        // named `vm-create-dialog-draft` in `default` gets a ConfigMap with
        // exactly the draft's name and namespace, and deleting the draft
        // after creating that VM would delete its template.
        try {
          await this.limaVMTemplateDraftDelete();
        } catch (error) {
          console.error('Failed to delete the Create VM dialog\'s draft template:', error);
        }
        if (outcome.result) {
          await this.limaVMCreate(outcome.result);
        }
      } catch (error) {
        this.SET_ERROR(error as Error);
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
