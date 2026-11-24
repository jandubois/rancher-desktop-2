<script>
import { LabeledInput } from '@components/Form/LabeledInput';
import { _CREATE } from '@shell/config/query-params';
import AdvancedSection from '@shell/components/AdvancedSection.vue';
import UnitInput from '@shell/components/form/UnitInput.vue';

const durationUnitSeconds = {
  h: 3600, m: 60, s: 1, ms: 1e-3, us: 1e-6, ns: 1e-9,
};
// Go writes microseconds with the micro sign (U+00B5), and it also reads
// the Greek mu (U+03BC) and "us".
const durationPart = /(\d+\.?\d*|\.\d+)(h|ms|[u\u00b5\u03bc]s|ns|m|s)/g;
const durationPattern = new RegExp(`^\\+?(?:${ durationPart.source })+$`);

// Rancher stores a pool's unhealthyNodeTimeout as a Go duration, such as
// "5m0s". Someone editing the YAML can write any form that Go's
// time.ParseDuration accepts, such as "1m30.5s" or ".5h". This function
// rounds up, so the Auto Replace field never shows 0 for a timeout above 0.
// If it did, clicking into the field and out again would store 0s and turn
// Auto Replace off.
function durationSeconds(duration) {
  const text = duration || '';

  if (!durationPattern.test(text)) {
    return 0;
  }
  let seconds = 0;

  for (const [, number, unit] of text.matchAll(durationPart)) {
    seconds += Number(number) * durationUnitSeconds[unit.replace(/^[\u00b5\u03bc]/, 'u')];
  }

  // Go counts whole nanoseconds, so round to them before rounding up.
  // Otherwise float error turns "4.15m", which is 249 seconds, into
  // 249.00000000000003, and Math.ceil returns 250.
  return Math.ceil(Math.round(seconds * 1e9) / 1e9);
}

export default {
  name: 'MachineConfigLima',

  components: {
    AdvancedSection, LabeledInput, UnitInput
  },

  emits: ['validationChanged'],

  props: {
    // The LimaMachineTemplate of the pool
    value: {
      type:     Object,
      required: true,
    },

    mode: {
      type:    String,
      default: _CREATE,
    },

    busy: {
      type:    Boolean,
      default: false,
    },

    disabled: {
      type:    Boolean,
      default: false,
    },

    // Rancher's cluster form passes the list of all machine pools and this pool's index.
    machinePools: {
      type:     Array,
      required: true,
    },

    poolIndex: {
      type:     Number,
      required: true,
    },
  },

  data() {
    return { unhealthyNodeTimeoutSeconds: 0 };
  },

  created() {
    this.value.spec = this.value.spec || {};
    this.value.spec.template = this.value.spec.template || {};
    this.value.spec.template.spec = this.value.spec.template.spec || {};
    this.unhealthyNodeTimeoutSeconds = durationSeconds(this.pool.unhealthyNodeTimeout);
    this.$emit('validationChanged', true);
  },

  computed: {
    pool() {
      return this.machinePools[this.poolIndex].pool;
    },

    spec() {
      return this.value.spec.template.spec;
    },

    cpus: {
      get() {
        return this.spec.cpus;
      },
      set(neu) {
        const cpus = parseInt(neu, 10);

        if (Number.isNaN(cpus)) {
          delete this.spec.cpus;
        } else {
          this.spec.cpus = cpus;
        }
      },
    },

    memory: {
      get() {
        return this.spec.memory;
      },
      set(neu) {
        this.setQuantity('memory', neu);
      },
    },

    disk: {
      get() {
        return this.spec.disk;
      },
      set(neu) {
        this.setQuantity('disk', neu);
      },
    },
  },

  methods: {
    // Rancher's cluster form hides a pool's Advanced section, Auto Replace
    // included, for an upstream Cluster API provider. But Rancher still has
    // Cluster API replace the unhealthy nodes of a pool whose
    // unhealthyNodeTimeout is above 0, so this form offers Auto Replace itself.
    setUnhealthyNodeTimeout(seconds) {
      // UnitInput emits null when the user empties the field. That stores 0s,
      // which turns Auto Replace off.
      this.pool.unhealthyNodeTimeout = `${ parseInt(seconds, 10) || 0 }s`;
    },

    // An empty quantity leaves the field unset, so the provider applies its default.
    setQuantity(field, neu) {
      const quantity = `${ neu ?? '' }`.trim();

      if (quantity) {
        this.spec[field] = quantity;
      } else {
        delete this.spec[field];
      }
    },
  },
};
</script>

<template>
  <div>
    <div class="row mb-20">
      <div class="col span-4">
        <LabeledInput
          v-model:value="cpus"
          type="number"
          min="1"
          :mode="mode"
          :disabled="disabled || busy"
          :label="t('lima.machineConfig.cpus.label')"
        />
      </div>
      <div class="col span-4">
        <LabeledInput
          v-model:value="memory"
          :mode="mode"
          :disabled="disabled || busy"
          :label="t('lima.machineConfig.memory.label')"
          :placeholder="t('lima.machineConfig.memory.placeholder')"
          :tooltip="t('lima.machineConfig.quantityTooltip')"
        />
      </div>
      <div class="col span-4">
        <LabeledInput
          v-model:value="disk"
          :mode="mode"
          :disabled="disabled || busy"
          :label="t('lima.machineConfig.disk.label')"
          :placeholder="t('lima.machineConfig.disk.placeholder')"
          :tooltip="t('lima.machineConfig.quantityTooltip')"
        />
      </div>
    </div>
    <AdvancedSection
      :mode="mode"
      :is-open-by-default="unhealthyNodeTimeoutSeconds > 0"
    >
      <h3>
        {{ t('cluster.machinePool.automation.label') }}
      </h3>
      <div class="row">
        <div class="col span-4">
          <h4>
            {{ t('cluster.machinePool.autoReplace.label') }}
            <i
              v-clean-tooltip="t('cluster.machinePool.autoReplace.toolTip')"
              class="icon icon-info icon-lg"
            />
          </h4>
          <UnitInput
            v-model:value="unhealthyNodeTimeoutSeconds"
            :hide-arrows="true"
            :placeholder="t('containerResourceLimit.cpuPlaceholder')"
            :mode="mode"
            :output-modifier="true"
            :base-unit="t('cluster.machinePool.autoReplace.unit')"
            :disabled="disabled || busy"
            @update:value="setUnhealthyNodeTimeout"
          />
        </div>
      </div>
    </AdvancedSection>
  </div>
</template>
