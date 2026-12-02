<script lang="ts">
import { defineComponent } from 'vue';

import { _VIEW } from '@pkg/config/query-params';
import { randomStr } from '@pkg/utils/string';

export default defineComponent({
  props: {
    /**
     * The name of the input, for grouping.
     */
    name: {
      type:    String,
      default: '',
    },

    /**
     * The value for this option.
     */
    val: {
      required:  true,
      validator: () => true,
    },

    /**
     * The selected value.
     */
    value: {
      required:  true,
      validator: () => true,
    },

    /**
     * The label shown next to the radio.
     */
    label: {
      type:    String,
      default: '',
    },

    /**
     * Disable the radio.
     */
    disabled: {
      type:    Boolean,
      default: false,
    },

    /**
     * The radio editing mode.
     * @values _EDIT, _VIEW
     */
    mode: {
      type:    String,
      default: 'edit',
    },

    /**
     * The i18n key to use for the radio description.
     */
    descriptionKey: {
      type:    String,
      default: null,
    },

    /**
     * The radio description.
     */
    description: {
      type:    String,
      default: null,
    },
  },

  data() {
    return {
      isChecked:    this.value === this.val,
      randomString: `${ randomStr() }-radio`,
    };
  },

  computed: {
    /**
     * Determines if the radio is disabled.
     */
    isDisabled(): boolean {
      return this.mode === _VIEW || this.disabled;
    },

    /**
     * Determines if the label for the radio should be muted.
     */
    muteLabel(): boolean {
      // Don't mute the label if the mode is view and the button is checked
      return this.disabled && !(this.mode === _VIEW && this.isChecked);
    },

    /**
     * Determines if the description slot is in use.
     */
    hasDescriptionSlot(): boolean {
      return !!this.$slots.description;
    },

    hasDescription(): boolean {
      return this.hasDescriptionSlot || !!this.description || !!this.descriptionKey;
    },

    hasLabelSlot(): boolean {
      return !!this.$slots.label;
    },
  },

  watch: {
    value(neu) {
      this.isChecked = this.val === neu;
      if (this.isChecked) {
        (this.$refs.custom as HTMLElement).focus();
      }
    },
  },

  methods: {
    /**
     * Emits the input event.
     */
    clicked(event: MouseEvent | KeyboardEvent) {
      const target = event.target;

      if (this.isDisabled || (target instanceof HTMLElement && target.tagName === 'A')) {
        return;
      }

      this.$emit('update:value', this.val);
    },
  },
});
</script>

<template>
  <label
    :class="{ disabled: isDisabled, 'radio-container': true }"
    @keydown.enter="clicked($event)"
    @keydown.space="clicked($event)"
    @click.stop="clicked($event)"
  >
    <input
      :id="randomString"
      :disabled="isDisabled"
      :name="name"
      :value="'' + val"
      :checked="isChecked"
      type="radio"
      :tabindex="-1"
      @click.stop.prevent
    >
    <span
      ref="custom"
      :class="[isDisabled ? 'text-muted' : '', 'radio-custom']"
      :tabindex="isDisabled ? -1 : 0"
      :aria-label="label"
      :aria-checked="isChecked"
      :aria-describedby="hasDescription ? randomString + '-description' : undefined"
      role="radio"
    />
    <div class="labeling">
      <span :class="[muteLabel ? 'text-muted' : '', 'radio-label', 'm-0']">
        <slot
          v-if="hasLabelSlot"
          name="label"
        >
          <!-- slot content -->
        </slot>
        <span
          v-else-if="label"
          v-clean-html="label"
        />
      </span>
      <div
        v-if="descriptionKey || description"
        :id="randomString + '-description'"
        class="radio-button-outer-container-description"
      >
        <t
          v-if="descriptionKey"
          :k="descriptionKey"
        />
        <template v-else-if="description">
          {{ description }}
        </template>
      </div>
      <div
        v-else-if="hasDescriptionSlot"
        :id="randomString + '-description'"
        class="radio-button-outer-container-description"
      >
        <slot name="description" />
      </div>
    </div>
  </label>
</template>

<style lang='scss'>
$fontColor: var(--input-label);

.radio-view {
  display: flex;
  flex-direction: column;
  LABEL {
    color: var(--input-label);
  }
}

.radio-group {
  .text-label {
    display: block;
    padding-bottom: 5px;
  }
}

.radio-container {
  position: relative;
  display: inline-flex;
  align-items: flex-start;
  margin: 0 0 0 var(--outline-width);
  user-select: none;
  border-radius: var(--border-radius);
  padding-bottom: 5px;

  &,
  .radio-label,
  .radio-button-outer-container-description {
    cursor: pointer;
  }

  &.disabled,
  &.disabled .radio-label,
  &.disabled .radio-button-outer-container-description {
    cursor: not-allowed
  }

 .radio-custom {
    height: 14px;
    width: 14px;
    min-height: 14px;
    min-width: 14px;
    background-color: var(--input-bg);
    border-radius: 50%;
    transition: all 0.3s ease-out;
    border: 1.5px solid var(--border);
    margin-top: 5px;

    &:focus {
      outline: none;
      border-radius: 50%;
    }
  }

  input {
    display: none;
  }

  .radio-custom {
    &[aria-checked="true"] {
      background-color: var(--primary);
      -webkit-transform: rotate(0deg) scale(1);
      -ms-transform: rotate(0deg) scale(1);
      transform: rotate(0deg) scale(1);
      opacity:1;
      border: 1.5px solid var(--primary);

      // Ensure that checked radio buttons are muted but still visibly selected when muted
      &.text-muted {
        opacity: .25;
      }
    }
  }

  input:disabled ~ .radio-custom:not([aria-checked="true"]) {
    background-color: var(--disabled-bg);
    opacity: .25;
  }

  .radio-button-outer-container-description {
    color: $fontColor;
    font-size: 11px;
    margin-top: 5px;
  }

  .labeling {
    display: inline-flex;
    flex-direction: column;

    margin: 3px 10px 0px 5px;
  }
}

// A macOS radio button is a 16px disc with no border.  It has a faint fill
// when unchecked, and an accent fill with a white dot when checked.  The 4px
// margin keeps its centre on the same line as the 14px classic one.
:root.native-controls .radio-container {
  .radio-custom {
    height: 16px;
    width: 16px;
    min-height: 16px;
    min-width: 16px;
    margin-top: 4px;
    border: 0;
    background-color: color-mix(in srgb, var(--body-text) 10%, transparent);
    transition: none;

    &[aria-checked="true"] {
      border: 0;
      background: radial-gradient(circle, #FFFFFF 2.5px, var(--primary) 3px);
    }

    &:focus-visible {
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 50%, transparent);
    }
  }

  // macOS draws a disabled radio button as a fainter fill, not a translucent
  // one.
  input:disabled ~ .radio-custom:not([aria-checked="true"]) {
    background-color: color-mix(in srgb, var(--body-text) 5%, transparent);
    opacity: 1;
  }
}

</style>
