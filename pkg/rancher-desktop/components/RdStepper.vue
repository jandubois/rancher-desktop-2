<script lang="ts">
import { defineComponent } from 'vue';

import type { PropType } from 'vue';

// AppKit's autorepeat timing for a held NSStepper.
const REPEAT_DELAY = 500;
const REPEAT_INTERVAL = 100;

type Direction = 'up' | 'down';

/**
 * The macOS stepper beside a number field, shown only in native mode.
 * Keyboard and screen-reader users still step the value in the field itself,
 * so the stepper is hidden from screen readers and never takes focus.
 */
export default defineComponent({
  name:  'rd-stepper',
  props: {
    input: {
      type:    Object as PropType<HTMLInputElement | null>,
      default: null,
    },
    disabled: {
      type:    Boolean,
      default: false,
    },
  },
  data() {
    return {
      held:  null as Direction | null,
      timer: undefined as ReturnType<typeof setTimeout> | undefined,
    };
  },
  beforeUnmount() {
    this.release();
  },
  methods: {
    press(direction: Direction, event: PointerEvent) {
      const input = this.input;

      if (event.button !== 0 || !input || !this.canStep(input)) {
        return;
      }
      // Keep focus in the field.
      event.preventDefault();
      (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
      // With two pointers, a second press can come before the first release,
      // so stop the first press's timer.
      this.release();
      this.held = direction;
      this.step();
      this.repeat(REPEAT_DELAY);
    },
    repeat(delay: number) {
      this.timer = setTimeout(() => {
        this.step();
        this.repeat(REPEAT_INTERVAL);
      }, delay);
    },
    release() {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.held = null;
    },
    canStep(input: HTMLInputElement) {
      return !this.disabled && !input.disabled && !input.readOnly;
    },
    step() {
      const input = this.input;

      if (!input || !this.held) {
        return;
      }
      // The field can become disabled or read-only during a hold.
      if (!this.canStep(input)) {
        this.release();

        return;
      }
      const before = input.value;

      if (this.held === 'up') {
        input.stepUp();
      } else {
        input.stepDown();
      }
      if (input.value !== before) {
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    },
  },
});
</script>

<template>
  <span
    class="rd-stepper"
    :class="{ disabled, held }"
    aria-hidden="true"
  >
    <span
      v-for="direction in (['up', 'down'] as const)"
      :key="direction"
      class="rd-stepper-half"
      :class="[direction, { held: held === direction }]"
      :data-test="`stepper-${direction}`"
      @pointerdown="press(direction, $event)"
      @pointerup="release"
      @pointercancel="release"
      @lostpointercapture="release"
    >
      <svg
        viewBox="0 0 12 7"
        width="12"
        height="7"
      >
        <polyline points="0.75,6.25 6,1 11.25,6.25" />
      </svg>
    </span>
  </span>
</template>

<style lang="scss" scoped>
  .rd-stepper {
    display: none;
  }

  :root.native-controls .rd-stepper {
    position: relative;
    display: flex;
    flex: none;
    flex-direction: column;
    width: 20px;
    height: 24px;
    border-radius: 6px;
    overflow: hidden;
    color: color-mix(in srgb, var(--body-text) 85%, transparent);

    // The divider between the halves.
    &::after {
      content: '';
      position: absolute;
      top: calc(50% - 0.5px);
      left: 3px;
      right: 3px;
      height: 1px;
      background: color-mix(in srgb, var(--body-text) 15%, transparent);
      pointer-events: none;
    }

    &.held::after {
      display: none;
    }

    &.disabled {
      color: color-mix(in srgb, var(--body-text) 25%, transparent);

      &::after {
        background: color-mix(in srgb, var(--body-text) 13%, transparent);
      }

      .rd-stepper-half {
        background: color-mix(in srgb, var(--body-text) 4%, transparent);
      }
    }
  }

  .rd-stepper-half {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    background: color-mix(in srgb, var(--body-text) 7.5%, transparent);

    &.held {
      background: color-mix(in srgb, var(--body-text) 16.5%, transparent);
    }

    &.down svg {
      transform: rotate(180deg);
    }

    polyline {
      fill: none;
      stroke: currentColor;
      stroke-width: 1.5;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
  }
</style>
