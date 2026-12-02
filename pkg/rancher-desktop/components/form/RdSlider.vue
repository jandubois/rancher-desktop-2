<script lang="ts">
import { defineComponent } from 'vue';
import VueSlider from 'vue-3-slider-component';

import RdInput from '@pkg/components/RdInput.vue';
import RdFieldset from '@pkg/components/form/RdFieldset.vue';

// How long typing must pause before a typed value is passed on, so that
// typing a number such as 32 doesn't pass on its first digit, 3.
const TYPING_PAUSE_MS = 800;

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
    // The hover tips of the bands from `process`, in the same order
    processTips: {
      type:    Array,
      default: () => [],
    },
    isLocked: {
      type:    Boolean,
      default: false,
    },
  },
  data() {
    // The timer that passes on a typed value once typing pauses, and the text
    // it passes on
    return {
      typedTimer: undefined as ReturnType<typeof setTimeout> | undefined,
      typedText:  '',
    };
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
  watch: {
    // A new value from outside, such as from another client or the host's
    // limit, replaces a typed value still waiting, as a move of the rail does.
    // RdSlider drops the typed value before it passes on a change of its own,
    // so when that change comes back as a new value, there is nothing left to
    // drop.
    value() {
      this.dropTyped();
    },
  },
  beforeUnmount() {
    // A shortcut that switches to another page unmounts the slider without
    // blurring the box first, so pass on the typed value here.
    this.commitTyped();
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
      this.commitTyped();
      target.value = this.value.toString();
      this.$emit('blur');
    },
    // Every edit of the text box emits `edit` at once, so the parent can drop
    // its message about the value the box held before.  `change` would come
    // too late for that.  For a typed value it comes only after typing
    // pauses, and when the box holds no whole number it doesn't come at all.
    edited(event: Event) {
      const target = event.target as HTMLInputElement;

      this.$emit('edit');
      this.dropTyped();
      // Typing, deleting and pasting send an InputEvent; a step from an arrow
      // key or the stepper sends a plain Event, and is passed on at once.
      if (event instanceof InputEvent) {
        this.typedText = target.value;
        this.typedTimer = setTimeout(() => this.commitTyped(), TYPING_PAUSE_MS);
      } else {
        this.updatedVal(parseInt(target.value, 10));
      }
    },
    // Passes on a typed value still waiting for typing to pause.
    commitTyped() {
      if (this.typedTimer !== undefined) {
        const text = this.typedText;

        this.dropTyped();
        this.updatedVal(parseInt(text, 10));
      }
    },
    dropTyped() {
      clearTimeout(this.typedTimer);
      this.typedTimer = undefined;
      this.typedText = '';
    },
    // A move of the rail replaces a typed value still waiting.  A press on the
    // rail drops it too, through the template's mousedown and touchstart
    // listeners, because a press at the knob doesn't move the knob, and so
    // vue-slider doesn't emit `change`.  The press still takes focus from the
    // box, and without those listeners the box's blur would pass the typed
    // value on.
    railChanged(value: number) {
      this.dropTyped();
      this.updatedVal(value);
    },
    // A touch that turns into a swipe or a scroll doesn't take focus from the
    // box, so the box would keep showing the dropped text.  Blur the box, as a
    // mouse press does, so that it shows the value again.
    railTouched() {
      this.dropTyped();
      const input = (this.$refs.input as InstanceType<typeof RdInput>).inputElement;

      if (input && input === document.activeElement) {
        input.blur();
      }
    },
    // After a press on the rail, vue-slider handles the arrow keys pressed
    // anywhere in the window, until the next mouse press outside the rail.  So
    // after tabbing into the box, an arrow key moves the knob instead of
    // stepping the box.  Take the arrow keys back from vue-slider when the box
    // gets focus.
    focused() {
      (this.$refs.slider as InstanceType<typeof VueSlider>).blur();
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
        ref="input"
        type="number"
        class="slider-input"
        :value="value"
        :min="min"
        :max="max"
        :step="interval"
        :disabled="disabled"
        :is-locked="isLocked"
        @input="edited($event)"
        @keydown.enter="commitTyped()"
        @blur="blur($event)"
        @focus="focused()"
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
        @change="railChanged($event)"
        @mousedown="dropTyped()"
        @touchstart.passive="railTouched()"
      >
        <template #process="{ index, style }">
          <div
            v-clean-tooltip="processTips[index]"
            class="vue-slider-process"
            :style="style"
          />
        </template>
      </vue-slider>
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

// The band is as tall as the rail, 4px or 6px in native mode, which is too
// thin to hover over easily.  So the tip also shows when the pointer is in
// a transparent area 6px above or below the band.  A click in that area
// still reaches vue-slider and moves the knob, as a click on the rail does.
.vue-slider :deep(.vue-slider-process)::before {
  content: '';
  position: absolute;
  inset: -6px 0;
}

// A macOS slider has a 6px rail filled with the accent up to the knob.
// vue-slider makes the rail 4px tall, and the -1px offset keeps the taller
// rail centred on the same line, so the marks and the knob keep their places.
:root.native-controls .vue-slider :deep(.vue-slider-rail) {
  top: -1px;
  height: 6px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--body-text) 10%, transparent);
}

// The accent fill up to the knob, drawn over the process bands so they show
// only right of the knob.  vue-slider gives the bands z-index 1, the marks 4
// and the knob 5.  The fill belongs to the rail, which holds all three, so
// z-index 2 puts it above the bands and below the marks and the knob.
:root.native-controls .vue-slider :deep(.vue-slider-rail)::after {
  content: '';
  position: absolute;
  inset: 0 auto 0 0;
  z-index: 2;
  width: var(--rd-slider-fill);
  border-radius: inherit;
  background-color: var(--accent);
}

// The fill hides the bands left of the knob, but each band's hover area
// reaches 6px above and below the rail, past the fill.  This transparent
// strip lies over those areas and is as wide as the fill, so the pointer
// can't reach a hidden band and its tip doesn't show.  A click on the strip
// still moves the knob.
:root.native-controls .vue-slider :deep(.vue-slider-rail)::before {
  content: '';
  position: absolute;
  inset: -6px auto -6px 0;
  z-index: 2;
  width: var(--rd-slider-fill);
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
