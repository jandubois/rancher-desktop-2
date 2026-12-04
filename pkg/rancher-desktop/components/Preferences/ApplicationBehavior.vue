<script lang="ts" setup>
import os from 'os';

import { computed } from 'vue';
import { useStore } from 'vuex';

import PreferenceRadioFieldset from '@pkg/components/Preferences/PreferenceRadioFieldset.vue';
import { Theme } from '@pkg/config/settings';

defineOptions({ name: 'preferences-application-behavior' });

const store = useStore();

const selectedTheme = computed(() => store.getters['preferences/preferences'].application?.theme ?? Theme.SYSTEM);
const themeOptions = computed(() => Object.values(Theme).map(value => ({
  label:       store.getters['i18n/t'](`application.behavior.theme.options.${ value }.label`),
  value,
  description: store.getters['i18n/t'](`application.behavior.theme.options.${ value }.description`),
})));

// The native control style is implemented only on macOS.
const showControlStyle = os.platform() === 'darwin';
const selectedControlStyle = computed(() => store.getters['preferences/preferences'].application?.controlStyle ?? 'classic');
const controlStyleOptions = computed(() => ['classic', 'native'].map(value => ({
  label:       store.getters['i18n/t'](`application.behavior.controlStyle.options.${ value }.label`),
  value,
  description: store.getters['i18n/t'](`application.behavior.controlStyle.options.${ value }.description`),
})));
</script>

<template>
  <div class="application-behavior">
    <preference-radio-fieldset
      data-testid="theme"
      preference="application.theme"
      name="theme"
      :legend-text="t('application.behavior.theme.legendText')"
      :options="themeOptions"
      :value="selectedTheme"
    />
    <preference-radio-fieldset
      v-if="showControlStyle"
      data-testid="controlStyle"
      preference="application.controlStyle"
      name="controlStyle"
      :legend-text="t('application.behavior.controlStyle.legendText')"
      :options="controlStyleOptions"
      :value="selectedControlStyle"
    />
    <!-- RD1's Behavior settings, for reference.  The App doesn't have startup,
         background or notification icon settings, and this script doesn't bind them.
    <rd-fieldset
      data-testid="autoStart"
      :legend-text="t('application.behavior.autoStart.legendText')"
    >
      <rd-checkbox
        :label="t('application.behavior.autoStart.label')"
        :value="preferences.application.autoStart"
        :is-locked="isPreferenceLocked('application.autoStart')"
        @update:value="onChange('application.autoStart', $event)"
      />
    </rd-fieldset>
    <rd-fieldset
      data-testid="background"
      :legend-text="t('application.behavior.background.legendText')"
      :legend-tooltip="t('application.behavior.background.legendTooltip')"
      class="checkbox-group"
    >
      <rd-checkbox
        :label="t('application.behavior.startInBackground.label')"
        :value="preferences.application.startInBackground"
        :is-locked="isPreferenceLocked('application.startInBackground')"
        @update:value="onChange('application.startInBackground', $event)"
      />
      <rd-checkbox
        :label="t('application.behavior.windowQuitOnClose.label')"
        :value="preferences.application.window.quitOnClose"
        :is-locked="isPreferenceLocked('application.window.quitOnClose')"
        @update:value="onChange('application.window.quitOnClose', $event)"
      />
    </rd-fieldset>
    <rd-fieldset
      data-testid="notificationIcon"
      :legend-text="t('application.behavior.notificationIcon.legendText')"
    >
      <rd-checkbox
        :label="t('application.behavior.notificationIcon.label')"
        :value="preferences.application.hideNotificationIcon"
        :is-locked="isPreferenceLocked('application.hideNotificationIcon')"
        @update:value="onChange('application.hideNotificationIcon', $event)"
      />
    </rd-fieldset>
    -->
  </div>
</template>

<style lang="scss" scoped>
  .application-behavior {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
</style>
