<!--
  Component for selecting Kubernetes versions in the preferences dialog and
  the first-run dialog.
-->

<template>
  <rd-fieldset
    data-test="kubernetesVersion"
    :legend-text="kubernetesVersionLabel"
  >
    <!--
      - On macOS, Chrome and Electron can't style <option> elements, so the
      - full list marks the recommended versions with an <optgroup> instead.
      -->
    <show-all-select
      v-if="Object.keys(versions ?? {}).length > 0"
      class="select-k8s-version"
      :model-value="selectedVersion"
      :curated="recommendedVersions.map(([version]) => version)"
      :all="allVersions"
      :groups="versionGroups"
      :option-label="versionLabel"
      :disabled="isKubernetesDisabled"
      :is-locked="isPreferenceLocked('kubernetes.version')"
      @change="onChange($event.target.value)"
    />
    <select
      v-else
      disabled
    >
      <option v-text="versions ? t('kubernetesPrefs.version.empty') : t('kubernetesPrefs.version.unavailable')" />
    </select>
  </rd-fieldset>
</template>

<script lang="ts" setup>
import semverCompare from 'semver/functions/compare';
import { computed, onBeforeMount, onBeforeUnmount } from 'vue';
import { useStore } from 'vuex';

import ShowAllSelect from '@pkg/components/ShowAllSelect.vue';
import RdFieldset from '@pkg/components/form/RdFieldset.vue';

defineOptions({ name: 'kubernetes-version-selector' });

const store = useStore();
const t = computed(() => store.getters['i18n/t']);
const preferences = computed(() => store.getters['preferences/preferences']);
const cachedVersionsOnly = computed(() => store.state.network.offline);
const versions = computed(() => store.getters['kubernetes/k3sVersions']);
const channels = computed(() => store.getters['kubernetes/k3sChannels']);
/** The currently selected Kubernetes version. */
const selectedVersion = computed(() => {
  // If there is no version in the settings, try some fallbacks.
  const candidates = [
    preferences.value?.kubernetes?.version,
    channels.value?.stable,
    channels.value?.latest,
    ...Object.values(channels.value ?? {}).sort(semverCompareDesc),
    ...Object.keys(versions.value ?? {}).sort(semverCompareDesc),
  ];
  const fallback = preferences.value?.kubernetes?.version;
  return candidates.find(v => v && v in (versions.value ?? {})) ?? fallback;
});
/** recommendedVersions is a list of tuples, `[version, channels]` */
const recommendedVersions = computed(() => {
  const recommended = new Set(Object.values(channels.value ?? {}));
  return Object.keys(versions.value ?? {}).filter(v => recommended.has(v)).map(v => {
    const chs = Object.entries(channels.value ?? {})
      .filter(([_, ver]) => v === ver)
      .map(([ch]) => ch)
      // Drop all vaguely version-like channels
      .filter(ch => !/^v?\d+\.\d+/.test(ch));
    return [v, chs] as const;
  }).sort((a, b) => semverCompareDesc(a[0], b[0]));
});
const nonRecommendedVersions = computed(() => {
  const recommended = new Set(Object.values(channels.value ?? {}));
  return Object.keys(versions.value ?? {})
    .filter(v => !recommended.has(v))
    .sort(semverCompareDesc);
});
const allVersions = computed(() => Object.keys(versions.value ?? {}).sort(semverCompareDesc));
const versionGroups = computed(() => [
  { label: t.value('kubernetesPrefs.version.recommendedVersions'), values: recommendedVersions.value.map(([version]) => version) },
  { label: t.value('kubernetesPrefs.version.otherVersions'), values: nonRecommendedVersions.value },
].filter(group => group.values.length > 0));
/** Display text per recommended version, naming its channels. */
const recommendedLabels = computed(() => new Map(recommendedVersions.value.map(item => [item[0], formatRecommendedVersion(item)])));
const kubernetesVersionLabel = computed(() =>
  cachedVersionsOnly.value
    ? t.value('kubernetesPrefs.version.legendTextCached')
    : t.value('kubernetesPrefs.version.legendText'));
const isKubernetesDisabled = computed(() => !preferences.value?.kubernetes?.enabled);
const isPreferenceLocked = computed(() => store.getters['preferences/isPreferenceLocked']);

function semverCompareDesc(a: string, b: string) {
  try {
    return semverCompare(b, a);
  } catch {
    return String(b).localeCompare(String(a));
  }
}

function formatRecommendedVersion(input: readonly [string, string[]]) {
  const [version, channels] = input;
  if (channels.length === 0) {
    return version;
  }
  return `${ version } (${ channels.join(', ') })`;
}

function versionLabel(version: string) {
  return recommendedLabels.value.get(version) ?? version;
}

function onChange(version: string) {
  store.dispatch('preferences/modify', { key: 'kubernetes.version', value: version });
}

onBeforeMount(async() => {
  try {
    await store.dispatch('kubernetes/watchResources', ['configMaps']);
  } catch (err) {
    console.error('Failed to watch Kubernetes resources:', err);
  }
});
onBeforeUnmount(async() => {
  try {
    await store.dispatch('kubernetes/unwatchResources', ['configMaps']);
  } catch (err) {
    console.error('Failed to unwatch Kubernetes resources:', err);
  }
});

</script>

<style lang="scss" scoped>
  // A select is as wide as its widest option, and an option inside an
  // <optgroup> takes more room than the same option outside one. Without a
  // minimum width, the select would change width whenever "Show all"
  // switches lists, and the checkbox beside it would move. This width fits
  // the longest label we expect, such as "1.40.10 (latest, stable, testing)",
  // inside a group.
  :deep(select.select-k8s-version) {
    min-width: 17rem;
  }
</style>
