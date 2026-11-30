<script lang="ts">
import { PropType, defineComponent } from 'vue';

import RdSelect from '@pkg/components/RdSelect.vue';
import Checkbox from '@pkg/components/form/Checkbox.vue';

/**
 * A select over a curated list of values, with a "Show all" checkbox that
 * switches it to the full list.
 */
export default defineComponent({
  name:         'show-all-select',
  components:   { Checkbox, RdSelect },
  inheritAttrs: false,
  props:        {
    modelValue: {
      type:    String,
      default: '',
    },
    curated: {
      type:    Array as PropType<string[]>,
      default: () => [],
    },
    /** The full list, a superset of curated. */
    all: {
      type:    Array as PropType<string[]>,
      default: () => [],
    },
  },
  emits: ['update:modelValue'],
  data() {
    return { showAll: false };
  },
  computed: {
    options(): string[] {
      if (this.showAll) {
        return this.all;
      }
      // Keep a selected value outside the curated list visible, so a saved
      // choice never vanishes from its own select.
      return this.all.filter(value => this.curated.includes(value) || (value !== '' && value === this.modelValue));
    },
  },
});
</script>

<template>
  <div class="show-all-select">
    <rd-select
      v-bind="$attrs"
      :model-value="modelValue"
      @input="$emit('update:modelValue', $event)"
    >
      <option
        v-for="value in options"
        :key="value"
        :value="value"
      >
        {{ value }}
      </option>
    </rd-select>
    <checkbox
      :value="showAll"
      :label="t('generic.showAll')"
      @update:value="showAll = $event"
    />
  </div>
</template>

<style lang="scss" scoped>
  .show-all-select {
    display: flex;
    align-items: center;
    gap: 1rem;
  }
</style>
