<script lang="ts">
import { defineComponent } from 'vue';

import RdStepper from '@pkg/components/RdStepper.vue';

export default defineComponent({
  name:         'rd-input',
  components:   { RdStepper },
  inheritAttrs: false,
  props:        {
    value: {
      type:    [String, Number],
      default: null,
    },
    isLocked: {
      type:    Boolean,
      default: false,
    },
    tooltip: {
      type:    String,
      default: null,
    },
  },
  data() {
    return { inputElement: null as HTMLInputElement | null };
  },
  methods: {
    // The input element exists only after the first render, and $refs isn't
    // reactive, so a stepper bound to $refs would never get the element.
    // Data is reactive, so the stepper gets it on the next render.
    setInputElement(element: unknown) {
      this.inputElement = element as HTMLInputElement | null;
    },
  },
});
</script>

<template>
  <div
    class="rd-input-container"
    :class="$attrs.class"
  >
    <input
      :ref="setInputElement"
      v-bind="$attrs"
      :value="value"
      :class="{ locked: isLocked && !$attrs.disabled }"
      :disabled="!!$attrs.disabled || isLocked"
    >
    <rd-stepper
      v-if="$attrs.type === 'number'"
      :input="inputElement"
      :disabled="!!$attrs.disabled || isLocked"
    />
    <slot name="after">
      <i
        v-if="isLocked"
        v-tooltip="{
          content: tooltip || t('preferences.locked.tooltip'),
          placement: 'right',
        }"
        class="icon icon-lock"
      />
    </slot>
  </div>
</template>

<style lang="scss" scoped>
  .rd-input-container {
    display: flex;
    align-items: center;
    gap: 0.5rem;

    .locked {
      color: var(--input-locked-text);

      &:hover {
        color: var(--input-locked-text);
      }
    }
  }
</style>
