<template>
  <button
    v-tooltip="label"
    data-testid="shell-session-button"
    type="button"
    class="btn btn-sm role-link shell-session-button"
    :aria-label="label"
    :disabled="disabled"
    @click.stop="$emit('click')"
  >
    <i
      aria-hidden="true"
      class="icon icon-terminal"
    />
    <span
      v-if="open"
      data-testid="shell-session-dot"
      class="session-dot"
    />
  </button>
</template>

<script lang="ts">
import { defineComponent } from 'vue';

/**
 * The shell button in a table row. A dot on the icon shows that the row's
 * container or VM has a shell session open.
 */
export default defineComponent({
  name: 'shell-session-button',

  props: {
    open: {
      type:    Boolean,
      default: false,
    },
    disabled: {
      type:    Boolean,
      default: false,
    },
  },

  emits: ['click'],

  computed: {
    label(): string {
      if (this.disabled) {
        return this.t('shellSessionButton.unavailable');
      }

      return this.open ? this.t('shellSessionButton.reattach') : this.t('shellSessionButton.open');
    },
  },
});
</script>

<style lang="scss" scoped>
  .shell-session-button {
    position: relative;
    padding: 0 0.5rem;

    // In dark mode the theme's disabled grey is brighter than the link colour,
    // so a disabled icon would stand out more than an enabled one. Keep the
    // link colour and fade it instead.
    &:disabled {
      color: var(--link) !important;
      opacity: 0.4;
    }

    // The icon font draws its glyphs up from the text baseline, so the icon
    // sits above the middle of the row's text. Lowering it by 15% centers it,
    // as the theme's .icon-lg does.
    .icon {
      font-size: 16px;
      vertical-align: -15%;
    }
  }

  .session-dot {
    position: absolute;
    // The icon's vertical-align lowers it by 15% of its 16px line height.
    // Lower the dot by the same amount to keep it on the icon's corner.
    top: calc(0.25rem + 0.15 * 16px);
    right: 0.25rem;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background-color: var(--success);
  }
</style>
