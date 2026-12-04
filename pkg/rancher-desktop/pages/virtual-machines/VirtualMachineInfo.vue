<template>
  <div
    class="virtual-machine-info-page"
    data-testid="virtual-machine-info"
  >
    <banner
      v-if="errorMessage"
      color="error"
      @close="store.commit('rdd/SET_ERROR', undefined)"
    >
      {{ errorMessage }}
    </banner>
    <div class="virtual-machine-info-body">
      <resource-switcher
        v-if="switcherOpen"
        :active-id="target"
        :heading="t('virtualMachines.info.switcher.heading', { count: switcherItems.length })"
        :items="switcherItems"
        page-id="virtualMachines"
        @select="switchVM"
      />
      <rd-tabbed
        :key="target"
        :flat="true"
        @changed="onTabChanged"
      >
        <!--
          The tabs only register headers and emit @active; their slots stay
          empty. The content below mixes v-if (the log viewer restarts its
          stream on each visit) with v-show (the shell terminal keeps its DOM
          and session across tab switches).
        -->
        <tab
          :label="t('detailsPage.tab.logs')"
          name="tab-logs"
          :weight="1"
          @active="activeTab = 'tab-logs'"
        />
        <tab
          :label="t('detailsPage.tab.shell')"
          name="tab-shell"
          :weight="0"
          @active="activeTab = 'tab-shell'"
        />
        <template #tab-row-extras>
          <log-search
            v-if="activeTab === 'tab-logs'"
            :viewer="logViewer"
          />
        </template>
        <div class="tab-content">
          <log-viewer
            v-if="activeTab === 'tab-logs'"
            ref="logViewer"
            :url="logURL"
            :retry-on-error="true"
            :format-line="formatLogrusLine"
          />
          <banner
            v-if="activeTab === 'tab-shell' && listLoaded && vm && !isRunning"
            data-testid="shell-not-running"
          >
            <span class="shell-notice-message">{{ t('terminalSession.notice.notRunning', { name }) }}</span>
            <button
              v-if="!isAppOwned(vm)"
              class="btn btn-sm role-secondary shell-notice-action"
              data-testid="shell-start"
              :disabled="!!vm.spec?.running"
              @click="startVM"
            >
              {{ startButtonLabel }}
            </button>
          </banner>
          <banner
            v-if="activeTab === 'tab-shell' && listLoaded && isRunning && shellActivatedFor !== target"
            data-testid="shell-no-session"
          >
            <span class="shell-notice-message">{{ t('terminalSession.notice.noSession', { name }) }}</span>
            <button
              class="btn btn-sm role-secondary shell-notice-action"
              data-testid="shell-open"
              @click="openShell"
            >
              {{ t('terminalSession.notice.open') }}
            </button>
          </banner>
          <!--
            Mounting the terminal attaches to the VM's shell session or starts a
            new shell, and rdd keeps that shell after the terminal detaches. So
            the terminal mounts only for shellActivatedFor, and only while that
            VM runs.
          -->
          <terminal-session
            v-if="isRunning && shellActivatedFor === target"
            v-show="activeTab === 'tab-shell'"
            ref="vmShell"
            :key="target"
            class="virtual-machine-shell-component"
            controller="limavm"
            endpoint="shell"
            :target="target"
            :target-running="isRunning"
          />
        </div>
      </rd-tabbed>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useStore } from 'vuex';

import Banner from '@pkg/components/Banner.vue';
import LogSearch from '@pkg/components/LogSearch.vue';
import LogViewer from '@pkg/components/LogViewer.vue';
import ResourceSwitcher from '@pkg/components/ResourceSwitcher.vue';
import RdTabbed from '@pkg/components/Tabbed/RdTabbed.vue';
import Tab from '@pkg/components/Tabbed/Tab.vue';
import TerminalSession from '@pkg/components/TerminalSession.vue';
import { usePassthroughURL } from '@pkg/composables/passthrough';
import { isAppOwned, limaVMStatus } from '@pkg/utils/limaVMStatus';
import { formatLogrusLine } from '@pkg/utils/logrusLine';
import { isSwitcherOpen, selectedIds, type ResourceSwitcherItem } from '@pkg/utils/resourceSwitcher';
import { watchDetailsResource } from '@pkg/utils/sectionPages';
import { takeShellRequest } from '@pkg/utils/shellRequest';

import type { IoRancherdesktopLimaV1alpha1LimaVM as LimaVM } from '@rdd-client';

const route = useRoute();
const router = useRouter();
const store = useStore();
const t = (key: string, args?: Record<string, unknown>) => store.getters['i18n/t'](key, args);

const namespace = computed(() => route.params.namespace as string);
const name = computed(() => route.params.name as string);
const target = computed(() => `${ namespace.value }/${ name.value }`);

const logViewer = ref<InstanceType<typeof LogViewer> | null>(null);
const vmShell = ref<InstanceType<typeof TerminalSession> | null>(null);

const activeTab = ref<'tab-logs' | 'tab-shell'>('tab-logs');

// The host agent log of a long-running VM reaches tens of thousands of lines,
// nearly all of them debug output, so the viewer starts with only the newest.
const LOG_TAIL_LINES = 10000;

const logsBaseURL = usePassthroughURL('limavm', 'logs');
const logURL = computed(() => {
  if (!logsBaseURL.value) {
    return undefined;
  }
  const url = new URL(`${ encodeURIComponent(namespace.value) }/${ encodeURIComponent(name.value) }`, logsBaseURL.value);

  url.searchParams.set('tail', String(LOG_TAIL_LINES));

  return url.href;
});

const vms = computed<LimaVM[]>(() => store.state.rdd.limaVMs ?? []);

const vm = computed(() => {
  return vms.value.find(item => item.metadata?.namespace === namespace.value && item.metadata?.name === name.value);
});

const isRunning = computed(() => !!vm.value && limaVMStatus(vm.value).state === 'Running');

// The terminal mounts only for this target. It is set when the user opens the
// page with the list's Shell action, clicks the Shell tab, clicks Start or
// "Open a shell" on it, or arrives at or switches to a VM that already has a
// shell session while the Shell tab shows. Any other switch clears it.
const shellActivatedFor = ref('');

// The user can ask for a shell in a VM before this page's watch has loaded
// the VMs, with the list's Shell action or a click on the Shell tab. This
// holds that VM.
let shellAskedFor = takeShellRequest(target.value) ? target.value : '';

const vmsWatch = watchDetailsResource(store, router, {
  module:    'rdd',
  resource:  'limaVMs',
  isMissing: () => !vm.value,
  onError:   error => store.commit('rdd/SET_ERROR', error),
});
const listLoaded = vmsWatch.loaded;

// Once this page's watch has loaded the VMs, and only while the Shell tab
// shows, open a shell if the user asked for one in the current VM. Otherwise,
// as after a switch, attach only to an open shell session.
watch(listLoaded, (loaded) => {
  if (loaded && activeTab.value === 'tab-shell' && (shellAskedFor === target.value || vm.value?.status?.shellSessionOpen)) {
    openShell();
  }
});

const startButtonLabel = computed(() => {
  if (vm.value && limaVMStatus(vm.value).state === 'Starting') {
    return t('terminalSession.notice.starting');
  }
  return t('terminalSession.notice.start');
});

const switcherOpen = computed(() => isSwitcherOpen(route.query));

// Every LimaVM, or only the selected ones when the route query has a
// selection. The current VM is always listed.
const switcherItems = computed<ResourceSwitcherItem[]>(() => {
  const selected = selectedIds(route.query);

  return vms.value
    .map(item => ({ item, id: `${ item.metadata?.namespace }/${ item.metadata?.name }` }))
    .filter(({ id }) => !selected || id === target.value || selected.includes(id))
    .map(({ item, id }) => ({
      id,
      label:            item.metadata?.name ?? '',
      running:          limaVMStatus(item).state === 'Running',
      shellSessionOpen: !!item.status?.shellSessionOpen,
      group:            item.metadata?.namespace ?? '',
    }));
});

const errorMessage = computed(() => store.state.rdd.error ? `${ store.state.rdd.error }` : null);

watch([namespace, name], () => {
  store.dispatch('page/setHeader', {
    title:       name.value,
    description: t('virtualMachines.info.description', { namespace: namespace.value }),
    action:      'VirtualMachineStatusBadge',
    leading:     'ResourceSwitcherToggle',
  });
}, { immediate: true });

const openShell = () => {
  shellActivatedFor.value = target.value;
  nextTick(() => vmShell.value?.focus());
};

// A click on the Shell tab opens a shell. Loading the page with #tab-shell
// selects the tab too, but that happens before this page's watch has loaded
// the VMs. Until then, this watcher ignores a selection of the Shell tab,
// whether it comes from the hash or from a click. onTabChanged records such a
// click, and the listLoaded watcher above then decides whether to open a
// shell. A switch remounts rd-tabbed, and its Shell tab then sets activeTab to
// 'tab-shell' again. The value doesn't change, so this watcher doesn't run on
// a switch.
watch(activeTab, (tab) => {
  if (tab === 'tab-shell' && listLoaded.value) {
    openShell();
  }
});

// rd-tabbed selects the tab named in the route's hash when it mounts. When the
// user selects a tab, rd-tabbed sends `changed` before the route's hash
// updates. So a selection of the Shell tab while the hash doesn't name it
// comes from the user. If that happens before the list loads, the user has
// asked for a shell in the current VM.
const onTabChanged = ({ selectedName }: { selectedName: string }) => {
  if (selectedName === 'tab-shell' && route.hash !== '#tab-shell' && !listLoaded.value) {
    shellAskedFor = target.value;
  }
};

// Clicking through VMs in the switcher must not leave a shell in each of
// them. So a switch opens the terminal only on the Shell tab, and only when
// rdd already holds a shell session for the new VM. Until this page's watch
// has loaded the VMs, the listLoaded watcher above decides instead.
watch(target, () => {
  if (!listLoaded.value) {
    return;
  }
  if (activeTab.value === 'tab-shell' && vm.value?.status?.shellSessionOpen) {
    openShell();
  } else {
    shellActivatedFor.value = '';
  }
});

// A start from this page asks for a shell, so the terminal opens once the VM runs.
const startVM = () => {
  shellActivatedFor.value = target.value;
  store.dispatch('rdd/limaVMSetRunning', { namespace: namespace.value, name: name.value, running: true });
};

// Replace the route instead of pushing one, so the title's back button still
// returns to the Virtual Machines page.
const switchVM = (id: string) => {
  const [vmNamespace, vmName] = id.split('/');

  router.replace({
    name: route.name, params: { namespace: vmNamespace, name: vmName }, query: route.query, hash: route.hash,
  });
};

onBeforeUnmount(() => {
  store.dispatch('page/setAction', { action: '' });
  store.dispatch('page/setLeading', { leading: '' });
  vmsWatch.stop();
});
</script>

<style lang="scss" scoped>
.virtual-machine-info-page {
  flex: 1;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  min-height: 0;
}

.virtual-machine-info-body {
  flex: 1;
  display: flex;
  min-height: 0;
}

.tab-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  // xterm gives its screen a width in pixels. Without containment, that width
  // would keep the tabs from shrinking when the switcher list opens or widens,
  // and the list would get squeezed instead.
  contain: inline-size;
}

.shell-notice-message {
  align-self: center;
}

.shell-notice-action {
  margin-left: auto;
}

// Stretch the Tabbed wrappers to fill the page; without this the terminal's
// flex height resolves against content and collapses to a single row.
:deep(.action-tabs) {
  flex: 1;
  min-width: 0;
  min-height: 0;
}

:deep(.tab-container) {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

:deep(.log-viewer-component),
:deep(.virtual-machine-shell-component) {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
</style>
