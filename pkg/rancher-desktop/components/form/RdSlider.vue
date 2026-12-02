<script lang="ts">
import { defineComponent } from 'vue';
import VueSlider from 'vue-3-slider-component';

import RdInput from '@pkg/components/RdInput.vue';
import RdFieldset from '@pkg/components/form/RdFieldset.vue';

export default defineComponent({
  name:       'rd-slider',
  components: {
    VueSlider, RdFieldset, RdInput,
  },
  emits: {
    change: (value: number) => Number.isInteger(value),
    blur:   null,
    edit:   null,
  },
  props: {
    label: {
      type:    String,
      default: '',
    },
    value: {
      type:     Number,
      required: true,
    },
    min: {
      type:      Number,
      required:  true,
      validator: (value: number) => Number.isInteger(value),
    },
    max: {
      type:      Number,
      required:  true,
      validator: (value: number) => Number.isInteger(value),
    },
    interval: {
      type:      Number,
      default:   1,
      validator: (value: number) => Number.isInteger(value),
    },
    marks: {
      type:     Array,
      required: true,
    },
    disabled: {
      type:    Boolean,
      default: false,
    },
    process: {
      type:     Function,
      required: true,
    },
    isLocked: {
      type:    Boolean,
      default: false,
    },
  },
  computed: {
    /**
     * Where the knob is along the rail, as a percentage.  vue-slider places
     * the knob linearly over [min, max], and at the start for a value outside
     * that range.
     */
    fillPercent(): number {
      if (this.max <= this.min || this.value < this.min || this.value > this.max) {
        return 0;
      }

      return (this.value - this.min) / (this.max - this.min) * 100;
    },
  },
  methods: {
    updatedVal(value: number) {
      // When `value` is from the text box, it may not parse as a number (i.e.
      // it is NaN); guard against that.
      if (Number.isInteger(value)) {
        this.$emit('change', value);
      }
    },
    blur(event: FocusEvent) {
      const target = event.target as HTMLInputElement;
      target.value = this.value.toString();
      this.$emit('blur');
    },
    // Every edit of the text box emits `edit`, so the parent can drop a
    // message about the value the box held before, even when the box now
    // holds no whole number and so emits no `change`.
    edited(event: Event) {
      this.$emit('edit');
      this.updatedVal(parseInt((event.target as HTMLInputElement).value, 10));
    },
  },
});
</script>

<template>
  <rd-fieldset
    :legend-text="label"
    :is-locked="isLocked"
  >
    <div
      class="rd-slider"
      :style="{ '--rd-slider-fill': `${fillPercent}%` }"
    >
      <rd-input
        type="number"
        class="slider-input"
        :value="value"
        :min="min"
        :max="max"
        :step="interval"
        :disabled="disabled"
        :is-locked="isLocked"
        @input="edited($event)"
        @blur="blur($event)"
      >
        <template #after>
          <div class="empty-content" />
        </template>
      </rd-input>
      <vue-slider
        ref="slider"
        class="rd-slider-rail"
        :model-value="value"
        :min="min"
        :max="max"
        :interval="interval"
        :marks="marks"
        :tooltip="'none'"
        :disabled="disabled || isLocked"
        :process="process"
        @change="updatedVal($event)"
      />
    </div>
  </rd-fieldset>
</template>

<style lang="scss" scoped>
.rd-fieldset {
  width: 100%;
}

.rd-slider {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 2rem;
  margin-bottom: 1rem;
}

.rd-slider-rail {
  flex-grow: 1;
}

.labeled-input .vue-slider {
  margin: 2em 1em;
  flex: 1;
}

.vue-slider :deep(.vue-slider-rail) {
  background-color: var(--progress-bg);
}

.vue-slider :deep(.vue-slider-mark-step) {
  background-color: var(--checkbox-tick-disabled);
  opacity: 0.5;
}

.vue-slider :deep(.vue-slider-dot-handle) {
  background-color: var(--scrollbar-thumb);
  box-shadow: 0.5px 0.5px 2px 1px var(--darker);
}

@media screen and (prefers-color-scheme: dark) {
  .vue-slider :deep(.vue-slider-dot-handle) {
    background-color: var(--checkbox-tick-disabled);
  }
}

.vue-slider :deep(.vue-slider-process) {
  background-color: var(--error);
}

// A macOS slider has a 6px rail filled with the accent up to the knob.  The
// unsafe range uses the process band, so the rail draws the fill itself.
// vue-slider makes the rail 4px tall, and the -1px offset keeps the taller
// rail centred on the same line, so the marks and the knob keep their places.
:root.native-controls .vue-slider :deep(.vue-slider-rail) {
  $rail-color: color-mix(in srgb, var(--body-text) 10%, transparent);

  top: -1px;
  height: 6px;
  border-radius: 3px;
  background: linear-gradient(to right, var(--accent) var(--rd-slider-fill), #{$rail-color} var(--rd-slider-fill));
}

// The knob is a white pill, 20px by 16px.  The dot that holds it is 14px, the
// size in vue-slider's dotSize prop, so the margins centre the larger knob on
// the dot.
:root.native-controls .vue-slider :deep(.vue-slider-dot-handle) {
  width: 20px;
  height: 16px;
  margin: -1px 0 0 -3px;
  border-radius: 8px;
  background-color: #FFFFFF;
  box-shadow: 0 0.5px 2px rgba(0, 0, 0, 0.3), 0 0 0 0.5px rgba(0, 0, 0, 0.12);
}

// vue-slider moves the knob over 0.5s when the value changes other than by
// dragging, but the fill moves at once.  So in native mode the knob moves at
// once too.  vue-slider sets the transition inline, and only !important
// overrides an inline style.
:root.native-controls .vue-slider :deep(.vue-slider-dot) {
  transition: none !important;
}

.slider-input, .slider-input:focus, .slider-input:hover {
  max-width: 6rem;
}

// In native mode the field has a fixed width and a stepper beside it.
// Together they are wider than 6rem, and the limit above would shrink the
// field, so remove it.
:root.native-controls .slider-input {
  max-width: none;
}

.empty-content {
  display: none;
}
</style>
