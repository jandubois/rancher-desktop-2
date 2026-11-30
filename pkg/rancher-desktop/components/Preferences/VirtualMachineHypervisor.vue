<script lang="ts" setup>
import { computed, onBeforeMount, onBeforeUnmount } from 'vue';
import { useStore } from 'vuex';

import RadioButton from '@pkg/components/form/RadioButton.vue';
import RadioGroup from '@pkg/components/form/RadioGroup.vue';
import RdFieldset from '@pkg/components/form/RdFieldset.vue';
import * as RDDClient from '@rdd-client';

defineOptions({ name: 'preferences-virtual-machine-hypervisor' });

type VMTypeInfo = RDDClient.IoRancherdesktopRddV1alpha1HostInfoStatusVmTypesInner;

const groupName = 'vmType';
const store = useStore();
const t = computed(() => store.getters['i18n/t']);
const preferences = computed(() => store.getters['preferences/preferences']);
const isPreferenceLocked = computed(() => store.getters['preferences/isPreferenceLocked']);
const hostInfo = computed(() => store.state.rdd.hostInfos?.[0]);
const vmTypes = computed((): VMTypeInfo[] => hostInfo.value?.status?.vmTypes ?? []);
const options = computed(() => vmTypes.value.map(vmType => ({
  label:       t.value(`virtualMachine.type.options.${ vmType.name }.label`),
  value:       vmType.name,
  description: t.value(`virtualMachine.type.options.${ vmType.name }.description`),
  disabled:    !vmType.available,
  reason:      vmType.reason,
})));
// When vmType is unset, rdd starts the VM with the platform's default type,
// and it lists that type first.
const selected = computed(() => preferences.value?.virtualMachine?.vmType ?? vmTypes.value[0]?.name);

function setVMType(value: string) {
  store.dispatch('preferences/modify', { key: 'virtualMachine.vmType', value });
}

onBeforeMount(() => {
  store.dispatch('rdd/watchResources', ['hostInfos']);
});

onBeforeUnmount(() => {
  store.dispatch('rdd/unwatchResources', ['hostInfos']);
});

</script>

<template>
  <div class="virtual-machine-hypervisor">
    <rd-fieldset
      data-test="vmType"
      :legend-text="t('virtualMachine.type.legend')"
      :is-locked="isPreferenceLocked('virtualMachine.vmType')"
    >
      <template #default="{ isLocked }">
        <radio-group
          :options="options"
          :name="groupName"
          :disabled="isLocked"
          :class="{ 'locked-radio': isLocked }"
        >
          <template
            v-for="(option, index) in options"
            #[index]="{ isDisabled }"
            :key="groupName + '-' + index"
          >
            <radio-button
              :name="groupName"
              :value="selected"
              :val="option.value"
              :disabled="option.disabled || isDisabled"
              :data-test="option.value"
              @update:value="setVMType($event)"
            >
              <template #label>
                {{ option.label }}
              </template>
              <template #description>
                {{ option.description }}
                <p
                  v-if="option.disabled && option.reason"
                  class="unavailable-reason"
                  data-test="unavailableReason"
                >
                  {{ option.reason }}
                </p>
              </template>
            </radio-button>
          </template>
        </radio-group>
      </template>
    </rd-fieldset>
    <p class="restart-note">
      {{ t('virtualMachine.type.restartNote') }}
    </p>
  </div>
</template>

<style lang="scss" scoped>
  .restart-note {
    margin-top: 1rem;
  }
</style>
