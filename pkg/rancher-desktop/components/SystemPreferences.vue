<script>
import RdSlider from '@pkg/components/form/RdSlider.vue';
import { limaVMSizes } from '@pkg/utils/limaVMSizes';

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

    // Sizes of the other VMs, as limaVMSizes returns them
    otherVirtualMachines: {
      type:    Object,
      default: () => limaVMSizes([]),
    },
  },
  data() {
    // Each slider's out-of-range typed value, kept instead of its error message
    // so that the message follows the current limits and locale
    return { rejected: { memory: null, cpu: null } };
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
    memoryBands() {
      const { running, stopped } = this.otherVirtualMachines;

      return this.processBands(this.safeMinMemory, this.availMemoryInGB, this.reservedMemoryInGB, running.memoryInGB, stopped.memoryInGB, {
        reserved: this.t('systemPreferences.band.reserved.memory', { size: this.reservedMemoryInGB }),
        running:  this.t('systemPreferences.band.running.memory', { size: running.memoryInGB }),
        stopped:  this.t('systemPreferences.band.stopped.memory', { size: stopped.memoryInGB }),
      });
    },
    CPUBands() {
      const { running, stopped } = this.otherVirtualMachines;

      return this.processBands(this.safeMinCPUs, this.availNumCPUs, this.reservedNumCPUs, running.cpus, stopped.cpus, {
        reserved: this.t('systemPreferences.band.reserved.cpu', { size: this.reservedNumCPUs }),
        running:  this.t('systemPreferences.band.running.cpu', { size: running.cpus }),
        stopped:  this.t('systemPreferences.band.stopped.cpu', { size: stopped.cpus }),
      });
    },
    memoryTips() {
      return this.memoryBands.map(({ tip }) => tip);
    },
    CPUTips() {
      return this.CPUBands.map(({ tip }) => tip);
    },
  },
  methods: {
    processMemory() {
      return this.memoryBands.map(({ start, end, style }) => [start, end, style]);
    },
    processCPUs() {
      return this.CPUBands.map(({ start, end, style }) => [start, end, style]);
    },
    /**
     * The slider's process bands, in percent of the range from min to max:
     * the host reserve at the right end, then the other running VMs, then
     * the other stopped VMs, each clamped at min. Empty bands are left out.
     * Each band includes its hover tip from `tips`, so when a band is left
     * out, its tip is left out too.
     */
    processBands(min, max, reserved, running, stopped, tips = {}) {
      const percent = x => (x - min) * 100 / (max - min);
      const reserveStart = Math.max(min, max - reserved);
      const runningStart = Math.max(min, reserveStart - running);
      const stoppedStart = Math.max(min, runningStart - stopped);

      const bands = [
        [stoppedStart, runningStart, { backgroundColor: 'var(--stopped-vms-color)' }, tips.stopped],
        [runningStart, reserveStart, { backgroundColor: 'var(--running-vms-color)' }, tips.running],
        [reserveStart, max, {}, tips.reserved],
      ].filter(([start, end]) => end > start);

      // vue-slider rounds both ends of every band, which leaves a notch where
      // two bands meet, so square the ends that touch a neighbour.
      return bands.map(([start, end, style, tip], i) => ({
        start: percent(start),
        end:   percent(end),
        style: {
          ...style,
          ...(i > 0 && { borderTopLeftRadius: 0, borderBottomLeftRadius: 0 }),
          ...(i < bands.length - 1 && { borderTopRightRadius: 0, borderBottomRightRadius: 0 }),
        },
        tip,
      }));
    },
    updatedVal(value, key = 'memory') {
      this.clearError(key);
      if (this.hasError(key, value)) {
        this.rejected[key] = value;

        return;
      }

      this.$emit(`update:${ key }`, Number(value));
    },
    clearError(key) {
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
        (key === 'memory' && val > this.availMemoryInGB - this.safeReservedMemoryInGB - this.otherVirtualMachines.running.memoryInGB) ||
        (key === 'cpu' && val > this.availNumCPUs - this.reservedNumCPUs - this.otherVirtualMachines.running.cpus)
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
      :process-tips="memoryTips"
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
      :process-tips="CPUTips"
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
  --running-vms-color: color-mix(in srgb, var(--warning), var(--error));
  --stopped-vms-color: var(--muted);
}

/*
 * In the dark theme --muted is close to the rail's colour, so the band uses
 * the lighter --disabled-text there.  In the light theme --disabled-text is
 * dark enough to hide the slider's tick marks.
 */
@media screen and (prefers-color-scheme: dark) {
  .system-preferences {
    --stopped-vms-color: var(--disabled-text);
  }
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
