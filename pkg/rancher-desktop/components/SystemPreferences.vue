<script>
import RdSlider from '@pkg/components/form/RdSlider.vue';

// How long typing must pause before a typed value's error shows, so that
// typing a number such as 12 doesn't flash the below-minimum error at its
// first digit.
const ERROR_DELAY_MS = 800;

export default {
  components: { RdSlider },
  props:      {
    // Memory limits
    memoryInGB: {
      type:    Number,
      default: 2,
    },
    availMemoryInGB: {
      type:    Number,
      default: 0,
    },
    minMemoryInGB: {
      type:    Number,
      default: 2,
    },
    reservedMemoryInGB: {
      type:    Number,
      default: 1,
    },
    isLockedMemory: {
      type:    Boolean,
      default: false,
    },

    // CPU limits
    numberCPUs: {
      type:    Number,
      default: 2,
    },
    availNumCPUs: {
      type:    Number,
      default: 0,
    },
    minNumCPUs: {
      type:    Number,
      default: 2,
    },
    reservedNumCPUs: {
      type:    Number,
      default: 0,
    },
    isLockedCpu: {
      type:    Boolean,
      default: false,
    },
  },
  data() {
    // Each slider's out-of-range typed value, kept instead of its error message
    // so that the message follows the current limits and locale
    return { rejected: { memory: null, cpu: null } };
  },
  created() {
    // Per slider, the timer that shows a rejected value's error after a pause
    this.errorTimers = {};
  },
  beforeUnmount() {
    Object.values(this.errorTimers).forEach(clearTimeout);
  },
  computed: {
    memoryMessage() {
      return this.errorText('memory') || (this.hasWarning('memory', this.safeMemory) ? this.t('systemPreferences.warning.memory') : '');
    },
    cpuMessage() {
      return this.errorText('cpu') || (this.hasWarning('cpu', this.safeCPUs) ? this.t('systemPreferences.warning.cpu') : '');
    },
    memoryMarks() {
      return this.makeMarks(this.safeMinMemory, this.availMemoryInGB);
    },
    CPUMarks() {
      return this.makeMarks(this.safeMinCPUs, this.availNumCPUs, 2);
    },
    disableMemory() {
      return this.availMemoryInGB <= this.minMemoryInGB;
    },
    disableCPUs() {
      return this.availNumCPUs <= this.minNumCPUs;
    },
    safeMinMemory() {
      return Math.min(this.minMemoryInGB, this.availMemoryInGB);
    },
    safeMinCPUs() {
      return Math.min(this.minNumCPUs, this.availNumCPUs);
    },
    safeMemory() {
      if (this.memoryInGB < this.safeMinMemory) {
        return this.safeMinMemory;
      } else if (this.memoryInGB > this.availMemoryInGB) {
        return this.availMemoryInGB;
      } else {
        return this.memoryInGB;
      }
    },
    safeReservedMemoryInGB() {
      return Math.min(this.reservedMemoryInGB, this.availMemoryInGB - this.safeMinMemory);
    },
    safeCPUs() {
      if (this.numberCPUs < this.safeMinCPUs) {
        return this.safeMinCPUs;
      } else if (this.numberCPUs > this.availNumCPUs) {
        return this.availNumCPUs;
      } else {
        return this.numberCPUs;
      }
    },
  },
  methods: {
    processMemory() {
      // The values here seem to always be in percentage.
      const percent = x => (x - this.safeMinMemory) * 100 / (this.availMemoryInGB - this.safeMinMemory);

      return [
        [
          percent(this.availMemoryInGB - this.safeReservedMemoryInGB),
          percent(this.availMemoryInGB),
          {},
        ],
      ];
    },
    processCPUs() {
      const percent = x => (x - this.minNumCPUs) * 100 / (this.availNumCPUs - this.minNumCPUs);

      return [
        [
          percent(Math.max(0, this.availNumCPUs - this.reservedNumCPUs)),
          percent(this.availNumCPUs),
          {},
        ],
      ];
    },
    updatedVal(value, key = 'memory') {
      this.clearError(key);
      if (this.hasError(key, value)) {
        this.errorTimers[key] = setTimeout(() => {
          this.rejected[key] = value;
        }, ERROR_DELAY_MS);

        return;
      }

      this.$emit(`update:${ key }`, Number(value));
    },
    clearError(key) {
      clearTimeout(this.errorTimers[key]);
      this.rejected[key] = null;
    },
    errorText(key) {
      const value = this.rejected[key];

      return value !== null && this.hasError(key, value) ? this.errorMessage(key, value) : '';
    },
    errorMessage(key, val) {
      if (key === 'memory') {
        return val > this.availMemoryInGB
          ? this.t('systemPreferences.error.memory.aboveHost', { max: this.availMemoryInGB })
          : this.t('systemPreferences.error.memory.belowMinimum', { min: this.safeMinMemory });
      }

      return val > this.availNumCPUs
        ? this.t('systemPreferences.error.cpu.aboveHost', { max: this.availNumCPUs })
        : this.t('systemPreferences.error.cpu.belowMinimum', { min: this.safeMinCPUs });
    },
    hasError(key, val) {
      return (
        (key === 'memory' && (val > this.availMemoryInGB || val < this.safeMinMemory)) ||
        (key === 'cpu' && (val > this.availNumCPUs || val < this.safeMinCPUs))
      );
    },
    hasWarning(key, val) {
      return (
        (key === 'memory' && val > this.availMemoryInGB - this.safeReservedMemoryInGB) ||
        (key === 'cpu' && val > this.availNumCPUs - this.reservedNumCPUs)
      );
    },
    makeMarks(min, max, mult = 8, steps = 8) {
      const marks = [...Array(Math.floor(max / mult))]
        .map((_x, i) => (i + 1) * mult);

      if (!marks.includes(min)) {
        marks.unshift(min);
      }

      if (!marks.includes(max)) {
        marks.push(max);
      }

      const step = Math.ceil((marks.length - min) / steps);

      return marks
        .filter((_val, i, arr) => i === 0 || i === arr.length - 1 || !(i % step));
    },
  },
};
</script>

<template>
  <div class="system-preferences">
    <rd-slider
      id="memoryInGBWrapper"
      ref="memory"
      :label="t('systemPreferences.memory')"
      :value="safeMemory"
      :min="safeMinMemory"
      :max="availMemoryInGB"
      :marks="memoryMarks"
      :disabled="disableMemory"
      :process="processMemory"
      :is-locked="isLockedMemory"
      @change="updatedVal($event, 'memory')"
      @blur="clearError('memory')"
      @edit="clearError('memory')"
    />
    <div
      class="slider-message"
      :class="errorText('memory') ? 'slider-error' : 'slider-warning'"
      aria-live="polite"
    >
      {{ memoryMessage }}
    </div>

    <rd-slider
      id="numCPUWrapper"
      ref="cpu"
      :label="t('systemPreferences.cpus')"
      :value="safeCPUs"
      :min="safeMinCPUs"
      :max="availNumCPUs"
      :interval="1"
      :marks="CPUMarks"
      :disabled="disableCPUs"
      :process="processCPUs"
      :is-locked="isLockedCpu"
      @change="updatedVal($event, 'cpu')"
      @blur="clearError('cpu')"
      @edit="clearError('cpu')"
    />
    <div
      class="slider-message"
      :class="errorText('cpu') ? 'slider-error' : 'slider-warning'"
      aria-live="polite"
    >
      {{ cpuMessage }}
    </div>
  </div>
</template>

<style scoped>
.system-preferences {
  display: flex;
  flex-direction: column;
  padding-right: 1rem;
}

/*
 * Keep one line of height even when empty, so the content below doesn't
 * move when a message appears.
 */
.slider-message {
  min-height: 1lh;
  margin-top: 0;
  margin-bottom: 0.5rem;
  font-size: 0.85rem;
}

/*
 * Native inputs are shorter, so the slider row is shorter, but the tick
 * labels still hang the same distance below the rail.  Without the extra
 * margin the message would overlap them.
 */
:root.native-controls .slider-message {
  margin-top: 0.5rem;
}

/*
 * In the light theme --warning is too pale to read as text on white, so the
 * warning text uses a darker shade of it there.
 */
.slider-warning {
  color: color-mix(in srgb, var(--warning), black 40%);
}

@media screen and (prefers-color-scheme: dark) {
  .slider-warning {
    color: var(--warning);
  }
}

.slider-error {
  color: var(--error);
}
</style>
