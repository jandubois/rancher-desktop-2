<script lang="ts" setup>
import os from 'os';

import { computed, onBeforeMount, onBeforeUnmount } from 'vue';
import { useStore } from 'vuex';

import RdInput from '@pkg/components/RdInput.vue';
import SystemPreferences from '@pkg/components/SystemPreferences.vue';
import RdFieldset from '@pkg/components/form/RdFieldset.vue';
import { limaVMSizes } from '@pkg/utils/limaVMSizes';
import { isAppOwned } from '@pkg/utils/limaVMStatus';
import parseQuantity from '@pkg/utils/parseQuantity';

defineOptions({ name: 'preferences-virtual-machine-hardware' });

const gigaScale = 2 ** 30;
const store = useStore();
const preferences = computed(() => store.getters['preferences/preferences']);
const isPreferenceLocked = computed(() => store.getters['preferences/isPreferenceLocked']);
const memoryInGB = computed(() => {
  // parseQuantity returns bytes; that is unreasonable for UI, so convert to GiB.
  const memoryInBytes = parseQuantity(preferences.value?.virtualMachine?.memory ?? '2Gi');
  return Math.floor(memoryInBytes / gigaScale);
});
const cpus = computed(() => preferences.value?.virtualMachine?.cpus ?? 1);
const hostInfo = computed(() => store.state.rdd.hostInfos?.[0]);
const availMemoryInGB = computed(() => {
  const memoryInBytes = parseQuantity(hostInfo.value?.status?.memory) || 2 * gigaScale;
  return Math.floor(memoryInBytes / gigaScale);
});
const availNumCPUs = computed(() => hostInfo.value?.status?.cpus || 1);
// The sizes of every VM but the App's own, which these sliders size.
const otherVirtualMachines = computed(() => limaVMSizes((store.state.rdd.limaVMs ?? []).filter(vm => !isAppOwned(vm))));
// Lima's WSL2 driver ignores the disk size.
const supportsDiskSize = os.platform() !== 'win32';
const diskInGiB = computed(() => {
  return Math.ceil(parseQuantity(preferences.value?.virtualMachine?.disk ?? '100Gi') / gigaScale);
});
// Lima can only grow a disk, so the applied size is the smallest one allowed.
const minDiskInGiB = computed(() => {
  const committed = store.getters['preferences/committed']?.virtualMachine?.disk;

  return Math.ceil(parseQuantity(committed ?? '100Gi') / gigaScale);
});

function setCPUs(value: number) {
  store.dispatch('preferences/modify', { key: 'virtualMachine.cpus', value });
}

function setMemory(value: number) {
  // The value is in GB; always add the `Gi` suffix when storing it.
  store.dispatch('preferences/modify', { key: 'virtualMachine.memory', value: value + 'Gi' });
}

function setDisk(value: string) {
  // Ignore an empty or partial value while the user is still typing.
  if (!/^\d+$/.test(value) || Number(value) <= 0) {
    return;
  }
  store.dispatch('preferences/modify', { key: 'virtualMachine.disk', value: Number(value) + 'Gi' });
}

onBeforeMount(() => {
  store.dispatch('rdd/watchResources', ['hostInfos', 'limaVMs']);
});

onBeforeUnmount(() => {
  store.dispatch('rdd/unwatchResources', ['hostInfos', 'limaVMs']);
});

</script>

<template>
  <div class="virtual-machine-hardware">
    <system-preferences
      data-testid="system-preferences"
      :data-memory-value="memoryInGB"
      :data-cpu-value="cpus"
      :memory-in-g-b="memoryInGB"
      :number-c-p-us="cpus"
      :avail-memory-in-g-b="availMemoryInGB"
      :avail-num-c-p-us="availNumCPUs"
      :reserved-memory-in-g-b="6"
      :reserved-num-c-p-us="1"
      :other-virtual-machines="otherVirtualMachines"
      :is-locked-memory="isPreferenceLocked('virtualMachine.memory')"
      :is-locked-cpu="isPreferenceLocked('virtualMachine.cpus')"
      @update:memory="setMemory($event)"
      @update:cpu="setCPUs($event)"
    />
    <rd-fieldset
      v-if="supportsDiskSize"
      class="disk-fieldset"
      :legend-text="t('virtualMachine.disk.label')"
      :is-locked="isPreferenceLocked('virtualMachine.disk')"
    >
      <div class="disk-row">
        <rd-input
          data-testid="disk-size"
          type="number"
          :min="minDiskInGiB"
          step="1"
          :value="diskInGiB"
          :is-locked="isPreferenceLocked('virtualMachine.disk')"
          @input="setDisk($event.target.value)"
        />
      </div>
      <p class="restart-notice">
        <i class="icon icon-info-circle" />
        {{ t('virtualMachine.disk.note') }}
      </p>
    </rd-fieldset>
  </div>
</template>

<style lang="scss" scoped>
  .disk-fieldset {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .disk-row {
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 0.5rem;

    // Scoped styles reach only RdInput's root element, not its <input>.
    // Wide enough for five digits.
    :deep(input) {
      width: 7rem;
    }
  }

  .restart-notice {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }
</style>
