<script lang="ts" setup>
import { computed } from 'vue';
import { useStore } from 'vuex';

import RadioButton from '@pkg/components/form/RadioButton.vue';
import RadioGroup from '@pkg/components/form/RadioGroup.vue';
import RdFieldset from '@pkg/components/form/RdFieldset.vue';

defineOptions({ name: 'preference-radio-fieldset' });

// A fieldset of radio buttons that edits one App preference.
const props = defineProps<{
  /** The preference's dotted path in the App spec, e.g. `application.theme`. */
  preference: string;
  /** The radio group's name; also prefixes each button's data-testid. */
  name:       string;
  legendText: string;
  options:    { label: string, value: string, description: string }[];
  value:      string;
}>();

const store = useStore();
const isLocked = computed(() => store.getters['preferences/isPreferenceLocked'](props.preference));

function onChange(value: string) {
  store.dispatch('preferences/modify', { key: props.preference, value });
}
</script>

<template>
  <rd-fieldset
    :legend-text="legendText"
    :is-locked="isLocked"
  >
    <template #default="{ isLocked: locked }">
      <radio-group
        :options="options"
        :name="name"
        :disabled="locked"
        :class="{ 'locked-radio': locked }"
      >
        <template
          v-for="(option, index) in options"
          #[index]="{ isDisabled }"
        >
          <radio-button
            :key="`${name}-${index}`"
            :name="name"
            :value="value"
            :val="option.value"
            :disabled="isDisabled"
            :data-testid="`${name}-${option.value}`"
            @update:value="onChange"
          >
            <template #label>
              {{ option.label }}
            </template>
            <template #description>
              {{ option.description }}
            </template>
          </radio-button>
        </template>
      </radio-group>
    </template>
  </rd-fieldset>
</template>
