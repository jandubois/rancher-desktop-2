<script lang="ts">
import { PropType, defineComponent } from 'vue';

import RdSelect from '@pkg/components/RdSelect.vue';
import Checkbox from '@pkg/components/form/Checkbox.vue';

/** A named subset of the full list, shown as an `<optgroup>`. */
export interface ShowAllSelectGroup {
  label:  string;
  values: string[];
}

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
    /**
     * Optional grouping of the full list. When given, "Show all" lists these
     * groups as `<optgroup>`s instead of the flat `all` list.
     */
    groups: {
      type:    Array as PropType<ShowAllSelectGroup[]>,
      default: () => [],
    },
    /** Maps a value to its displayed text; defaults to the value itself. */
    optionLabel: {
      type:    Function as PropType<(value: string) => string>,
      default: (value: string) => value,
    },
    disabled: {
      type:    Boolean,
      default: false,
    },
    isLocked: {
      type:    Boolean,
      default: false,
    },
  },
  emits: ['update:modelValue'],
  data() {
    return { showAll: false };
  },
  computed: {
    showGroups(): boolean {
      return this.showAll && this.groups.length > 0;
    },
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
      :disabled="disabled"
      :is-locked="isLocked"
      @input="$emit('update:modelValue', $event)"
    >
      <template v-if="showGroups">
        <optgroup
          v-for="group in groups"
          :key="group.label"
          :label="group.label"
        >
          <option
            v-for="value in group.values"
            :key="value"
            :value="value"
          >
            {{ optionLabel(value) }}
          </option>
        </optgroup>
      </template>
      <template v-else>
        <option
          v-for="value in options"
          :key="value"
          :value="value"
        >
          {{ optionLabel(value) }}
        </option>
      </template>
    </rd-select>
    <checkbox
      :value="showAll"
      :disabled="disabled || isLocked"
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
