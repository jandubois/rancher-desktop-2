<template>
  <div
    class="container-info-page"
    data-testid="container-info"
  >
    <banner
      v-if="errorMessage"
      color="error"
      @close="clearError"
    >
      {{ errorMessage }}
    </banner>
    <div class="container-info-body">
      <resource-switcher
        v-if="switcherOpen"
        :active-id="containerId"
        :heading="t('containerInfo.switcher.heading', { count: switcherItems.length })"
        :items="switcherItems"
        @select="switchContainer"
      />
      <rd-tabbed
        :key="containerId"
        :flat="true"
        @changed="onTabChanged"
      >
        <!--
          Tab components are used only to register headers and emit @active events; their slots
          are intentionally empty. Content is rendered in .tab-content below so we can mix
          v-if (destroy/recreate on switch) with v-show (preserve the shell terminal's DOM and
          pty process across tab switches).
        -->
        <!--
        <tab
          :label="t('containerInfo.info')"
          name="tab-info"
          :weight="3"
          @active="activeTab = 'tab-info'"
        />
        -->
        <!-- TODO: hide this tab entirely when not on the Moby engine -->
        <!--
        <tab
          :label="t('containerInfo.stats')"
          name="tab-stats"
          :weight="2"
          @active="activeTab = 'tab-stats'"
        />
        -->
        <tab
          :label="t('containerInfo.logs')"
          name="tab-logs"
          :weight="1"
          @active="activeTab = 'tab-logs'"
        />
        <tab
          :label="t('containerInfo.shell')"
          name="tab-shell"
          :weight="0"
          @active="activeTab = 'tab-shell'"
        />
        <template #tab-row-extras>
          <li
            v-if="activeTab === 'tab-logs'"
            class="search-widget"
            data-testid="search-widget"
          >
            <input
              ref="searchInput"
              v-model="searchTerm"
              :aria-label="t('containerInfo.search.ariaLabel')"
              class="search-input"
              data-testid="search-input"
              :placeholder="t('containerInfo.search.placeholder')"
              type="search"
              @input="onSearchInput"
              @keydown="handleSearchKeydown"
            >
            <button
              :disabled="!searchTerm"
              :aria-label="t('containerInfo.search.previousMatch')"
              class="search-btn btn role-tertiary"
              data-testid="search-prev-btn"
              :title="t('containerInfo.search.previousMatch')"
              @click="searchPrevious"
            >
              <i
                aria-hidden="true"
                class="icon icon-chevron-up"
              />
            </button>
            <button
              :disabled="!searchTerm"
              :aria-label="t('containerInfo.search.nextMatch')"
              class="search-btn btn role-tertiary"
              data-testid="search-next-btn"
              :title="t('containerInfo.search.nextMatch')"
              @click="searchNext"
            >
              <i
                aria-hidden="true"
                class="icon icon-chevron-down"
              />
            </button>
            <button
              :disabled="!searchTerm"
              :aria-label="t('containerInfo.search.clearSearch')"
              class="search-btn btn role-tertiary"
              data-testid="search-clear-btn"
              :title="t('containerInfo.search.clearSearch')"
              @click="clearSearch"
            >
              <i
                aria-hidden="true"
                class="icon icon-x"
              />
            </button>
          </li>
        </template>
        <div class="tab-content">
          <!--
          TODO: Re-enabling this feature is filed as
          https://github.com/rancher-sandbox/rancher-desktop-app/issues/38
          <container-inspect
            v-if="containerId && activeTab === 'tab-info'"
            :container-id="containerId"
            :namespace="namespace"
          />
          -->
          <!--
          <container-stats
            v-if="containerId && activeTab === 'tab-stats'"
            :container-id="containerId"
            :is-container-running="isRunning"
            :namespace="namespace"
          />
          -->
          <container-logs
            v-if="containerId && activeTab === 'tab-logs'"
            ref="containerLogs"
            :container-id="containerId"
            :is-running="isRunning"
          />
          <banner
            v-if="activeTab === 'tab-shell' && listLoaded && currentContainer && !isRunning"
            data-testid="shell-not-running"
          >
            <span class="shell-notice-message">{{ t('terminalSession.notice.notRunning', { name: containerName }) }}</span>
            <button
              class="btn btn-sm role-secondary shell-notice-action"
              data-testid="shell-start"
              :disabled="isStarting"
              @click="startContainer"
            >
              {{ startButtonLabel }}
            </button>
          </banner>
          <banner
            v-if="activeTab === 'tab-shell' && listLoaded && isRunning && shellTarget && shellActivatedFor !== shellTarget"
            data-testid="shell-no-session"
          >
            <span class="shell-notice-message">{{ t('terminalSession.notice.noSession', { name: containerName }) }}</span>
            <button
              class="btn btn-sm role-secondary shell-notice-action"
              data-testid="shell-open"
              @click="openShell"
            >
              {{ t('terminalSession.notice.open') }}
            </button>
          </banner>
          <!--
            Mounting the terminal attaches to the container's shell session or
            starts a new shell, and rdd keeps that shell after the terminal
            detaches. So the terminal mounts only for shellActivatedFor, and only
            while that container runs.
          -->
          <terminal-session
            v-if="isRunning && shellTarget && shellActivatedFor === shellTarget"
            v-show="activeTab === 'tab-shell'"
            ref="containerShell"
            :key="shellTarget"
            class="container-shell-component"
            controller="engine"
            endpoint="exec"
            :target="shellTarget"
            :target-running="isRunning"
          />
        </div>
      </rd-tabbed>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useStore } from 'vuex';

import Banner from '@pkg/components/Banner.vue';
import ContainerInspect from '@pkg/components/ContainerInspect.vue';
import ContainerLogs from '@pkg/components/ContainerLogs.vue';
import ContainerStats from '@pkg/components/ContainerStats.vue';
import ResourceSwitcher from '@pkg/components/ResourceSwitcher.vue';
import RdTabbed from '@pkg/components/Tabbed/RdTabbed.vue';
import Tab from '@pkg/components/Tabbed/Tab.vue';
import TerminalSession from '@pkg/components/TerminalSession.vue';
import { containerGroupLabel, containerProjectGroup, isListedContainer } from '@pkg/utils/containerList';
import { isSwitcherOpen, selectedIds, type ResourceSwitcherItem } from '@pkg/utils/resourceSwitcher';
import { watchDetailsResource } from '@pkg/utils/sectionPages';
import { takeShellRequest } from '@pkg/utils/shellRequest';

import type { IoRancherdesktopContainersV1alpha1Container as Container } from '@rdd-client';

// Router and Store
const route = useRoute();
const router = useRouter();
const store = useStore();
const t = (key: string, args?: Record<string, unknown>) => store.getters['i18n/t'](key, args);

// Template refs with proper typing
const containerLogs = ref<InstanceType<typeof ContainerLogs> | null>(null);
const containerShell = ref<InstanceType<typeof TerminalSession> | null>(null);
const searchInput = ref<HTMLInputElement | null>(null);

// Reactive data
const searchTerm = ref('');
const activeTab = ref<'tab-info' | 'tab-stats' | 'tab-logs' | 'tab-shell'>('tab-info');
// The terminal mounts only for this shell target. It is set when the user
// opens the page with the list's Shell action, clicks the Shell tab, clicks
// Start or "Open a shell" on it, or arrives at or switches to a container that
// already has a shell session. A switch to a container without a shell
// session clears it.
const shellActivatedFor = ref('');
// The pending start or unpause request: the shell target of its container,
// the action, and that container's last action when the request went out.
const pendingStart = shallowRef<{ target: string; state: 'start' | 'unpause'; lastAction: string }>();
// The pending request, once its container has had the action annotation.
const pendingStartAnnotated = shallowRef<typeof pendingStart.value>();

// Vuex integration
const supportsNamespaces = computed(() => store.getters['container-engine/supportsNamespaces']);
const namespace = computed(() => store.getters['container-engine/currentNamespace']);

// Computed properties
const error = computed(() => store.state['container-engine'].error);
const containerId = computed(() => route.params.id as string || '');

const currentContainer = computed(() => {
  return store.getters['container-engine/containerById'](containerId.value) ?? null;
});

const containerName = computed(() => {
  return currentContainer.value?.status?.name ?? containerId.value.substring(0, 12);
});

const isRunning = computed(() => {
  return currentContainer.value?.status?.status === 'running';
});

// The exec endpoint finds the container by the name of its Container mirror.
const shellTarget = computed(() => currentContainer.value?.metadata?.name ?? '');

const isPaused = computed(() => currentContainer.value?.status?.status === 'paused');

const lastAction = computed(() => {
  const action = currentContainer.value?.status?.lastAction;

  return action ? `${ action.action } ${ String(action.completedAt) }` : '';
});

// rdd writes status.lastAction only when an action completes. So a new last
// action means the request is done, even when it failed or left the container
// stopped. But completedAt has one-second precision, so a start or unpause
// that completes in the same second as an earlier one leaves lastAction
// unchanged. The watcher below ends the request in that case.
const isStarting = computed(() => {
  const request = pendingStart.value;

  return !!request && request.target === shellTarget.value && request.lastAction === lastAction.value && !isRunning.value;
});

// rdd removes the action annotation once it has written status.lastAction, so
// the annotation going away also ends the request. The annotation is missing
// until rdd's watch delivers it, so its absence counts only after it was seen.
const pendingStartAnnotation = computed(() => {
  const target = pendingStart.value?.target;
  const container = target ? store.getters['container-engine/containerById'](target) : undefined;

  return container?.metadata?.annotations?.['containers.rancherdesktop.io/action'];
});

watch(pendingStartAnnotation, (annotation) => {
  if (annotation) {
    pendingStartAnnotated.value = pendingStart.value;
  } else if (pendingStart.value && pendingStartAnnotated.value === pendingStart.value) {
    pendingStart.value = undefined;
  }
});

const startButtonLabel = computed(() => {
  if (isStarting.value) {
    if (pendingStart.value?.state === 'unpause') {
      return t('containerInfo.shellNotice.unpausing');
    }
    return t('terminalSession.notice.starting');
  }
  if (isPaused.value) {
    return t('containerInfo.shellNotice.unpause');
  }
  return t('terminalSession.notice.start');
});

const switcherOpen = computed(() => isSwitcherOpen(route.query));

// Every container listed on the Containers page, or only the selected ones
// when the route query has a selection. The current container is always listed.
const switcherItems = computed<ResourceSwitcherItem[]>(() => {
  const selected = selectedIds(route.query);
  const containers: Container[] = store.state['container-engine'].containers ?? [];

  return containers
    .filter(container => container.metadata?.name && container.status)
    .filter(container => isListedContainer(container, supportsNamespaces.value))
    .filter(container => !selected || container.metadata!.name === containerId.value || selected.includes(container.metadata!.name!))
    .map(container => ({
      id:               container.metadata!.name!,
      label:            container.status!.name,
      running:          container.status!.status === 'running',
      shellSessionOpen: !!container.status!.shellSessionOpen,
      group:            containerGroupLabel(containerProjectGroup(container), t),
    }));
});

// The user can ask for a shell in a container before this page's watch has
// loaded the containers, with the list's Shell action or a click on the Shell
// tab. This holds that container.
let shellAskedFor = takeShellRequest(containerId.value) ? containerId.value : '';

const containersWatch = watchDetailsResource(store, router, {
  module:    'container-engine',
  resource:  'containers',
  isMissing: () => !currentContainer.value,
  onError:   error => store.commit('container-engine/SET_ERROR', { source: 'containers', error }),
});
const listLoaded = containersWatch.loaded;

const errorMessage = computed(() => {
  if (['containers', 'namespaces'].includes(error.value?.source || '')) {
    return String(error.value?.error?.message ?? error.value?.error ?? error.value);
  }
  return null;
});

// Watchers
watch(containerName, (name) => {
  store.dispatch('page/setHeader', {
    title:       name || '',
    titleKey:    name ? '' : 'containerInfo.fallbackTitle',
    description: '',
    action:      'ContainerStatusBadge',
    leading:     'ResourceSwitcherToggle',
  });
}, { immediate: true });

const openShell = () => {
  shellActivatedFor.value = shellTarget.value;
  nextTick(() => containerShell.value?.focus());
};

// A click on the Shell tab opens a shell. Loading the page with #tab-shell
// selects the tab too, but that happens before this page's watch has loaded
// the containers. Until then, this watcher ignores a selection of the Shell
// tab, whether it comes from the hash or from a click. onTabChanged records
// such a click, and the listLoaded watcher below then decides whether to
// open a shell. A container switch remounts rd-tabbed, and its Shell tab then
// sets activeTab to 'tab-shell' again. The value doesn't change, so this
// watcher doesn't run on a switch.
watch(activeTab, (tab) => {
  if (tab === 'tab-shell' && shellTarget.value && listLoaded.value) {
    openShell();
  }
});

// rd-tabbed selects the tab named in the route's hash when it mounts. When the
// user selects a tab, rd-tabbed sends `changed` before the route's hash
// updates. So a selection of the Shell tab while the hash doesn't name it
// comes from the user. If that happens before the list loads, the user has
// asked for a shell in the current container.
const onTabChanged = ({ selectedName }: { selectedName: string }) => {
  if (selectedName === 'tab-shell' && route.hash !== '#tab-shell' && !listLoaded.value) {
    shellAskedFor = containerId.value;
  }
};

// Once this page's watch has loaded the containers, the Shell tab opens a
// shell if the user asked for one in the current container. Otherwise, as
// after a switch, it attaches only to an open shell session.
watch(listLoaded, (loaded) => {
  const sessionOpen = !!currentContainer.value?.status?.shellSessionOpen;

  if (loaded && activeTab.value === 'tab-shell' && shellTarget.value && (shellAskedFor === shellTarget.value || sessionOpen)) {
    openShell();
  }
});

// Clicking through containers in the switcher must not leave a shell in each
// of them. So a switch opens the terminal only when rdd already holds a shell
// session for the new container. A switch to a container without a shell
// session clears shellActivatedFor. If it still named the earlier container,
// a switch back would mount the terminal for that container again, and
// mounting starts a new shell when the old one has ended. Until this page's
// watch has loaded the containers, the listLoaded watcher above decides
// instead.
watch(shellTarget, (target, previous) => {
  const sessionOpen = !!currentContainer.value?.status?.shellSessionOpen;

  if (!listLoaded.value) {
    return;
  }
  if (activeTab.value === 'tab-shell' && target && previous && sessionOpen) {
    openShell();
  } else if (previous && !sessionOpen) {
    shellActivatedFor.value = '';
  }
});

// Each container has its own logs, so a search term does not carry over.
watch(containerId, () => {
  searchTerm.value = '';
});

// Methods as functions
const onSearchInput = () => {
  containerLogs.value?.performSearch(searchTerm.value);
};

const searchNext = () => {
  containerLogs.value?.searchNext(searchTerm.value);
};

const searchPrevious = () => {
  containerLogs.value?.searchPrevious(searchTerm.value);
};

const clearSearch = () => {
  searchTerm.value = '';
  containerLogs.value?.clearSearch();
  nextTick(() => {
    searchInput.value?.focus();
  });
};

const handleSearchKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Enter') {
    if (event.shiftKey) {
      searchPrevious();
    } else {
      searchNext();
    }
    event.preventDefault();
  } else if (event.key === 'Escape') {
    clearSearch();
    event.preventDefault();
  }
};

const handleGlobalKeydown = (event: KeyboardEvent) => {
  if (event.key === '/') {
    // Don't trigger if search input is already focused
    if (!searchInput.value?.contains(document.activeElement)) {
      event.preventDefault();
      searchInput.value?.focus();
      searchInput.value?.select();
    }
  }
};

const startContainer = async() => {
  const state = isPaused.value ? 'unpause' : 'start';
  const request = { target: shellTarget.value, state, lastAction: lastAction.value } as const;
  const errorBefore = error.value;

  // A start from the Shell tab asks for a shell, so the terminal opens once
  // the container runs.
  shellActivatedFor.value = shellTarget.value;
  pendingStart.value = request;
  await store.dispatch('container-engine/containerRequestAction', { container: currentContainer.value, state });
  // The store action reports a failed request through the page error and resolves.
  if (error.value !== errorBefore && pendingStart.value === request) {
    pendingStart.value = undefined;
  }
};

// Replace the route instead of pushing one, so the title's back button still
// returns to the Containers page.
const switchContainer = (id: string) => {
  router.replace({
    name: route.name, params: { ...route.params, id }, query: route.query, hash: route.hash,
  });
};

const clearError = () => {
  if (['containers', 'namespaces'].includes(error.value?.source || '')) {
    store.commit('container-engine/SET_ERROR', undefined);
  }
};

// Event handlers
// Lifecycle hooks
onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown);
});

onBeforeUnmount(() => {
  store.dispatch('page/setAction', { action: '' });
  store.dispatch('page/setLeading', { leading: '' });
  containersWatch.stop();

  window.removeEventListener('keydown', handleGlobalKeydown);
});
</script>

<style lang="scss" scoped>
.container-info-page {
  flex: 1;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  min-height: 0;
}

.search-widget {
  margin-left: auto;
  list-style: none;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.25rem 0.5rem;
  flex-shrink: 0;
}

.search-input {
  border: 1px solid var(--border);
  border-radius: var(--border-radius);
  background: var(--input-bg);
  color: var(--body-text);
  font-size: 13px;
  padding: 0 0.75rem;
  min-width: 200px;
  height: 32px;
  transition: border-color 0.2s ease;

  &::placeholder {
    color: var(--muted);
  }

  &:focus {
    border-color: var(--primary);
    outline: none;
  }
}

.search-btn {
  background: transparent;
  border: 1px solid var(--border);
  border-radius: var(--border-radius);
  padding: 0;
  cursor: pointer;
  color: var(--body-text);
  transition: all 0.2s ease;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 32px;
  min-height: 32px;

  &:hover:not(:disabled) {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  &:disabled {
    opacity: 0.3;
    cursor: not-allowed;
  }

  &:focus-visible {
    outline: 2px solid var(--primary);
    outline-offset: -2px;
  }

  .icon {
    font-size: 12px;
  }
}

.shell-notice-message {
  align-self: center;
}

.shell-notice-action {
  margin-left: auto;
}

.tab-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.container-info-body {
  flex: 1;
  display: flex;
  min-height: 0;
}

// Stretch the Tabbed wrappers to fill the page; without this the terminal's
// flex height resolves against content and collapses to a single row.
:deep(.action-tabs) {
  flex: 1;
  min-height: 0;
}

:deep(.tab-container) {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

:deep(.container-logs-component),
:deep(.container-shell-component),
:deep(.container-stats-component) {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
</style>
