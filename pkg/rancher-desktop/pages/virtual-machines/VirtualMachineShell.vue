<template>
  <div
    class="virtual-machine-shell-page"
    data-testid="virtual-machine-shell"
  >
    <banner
      v-if="errorMessage"
      color="error"
      @close="store.commit('rdd/SET_ERROR', undefined)"
    >
      {{ errorMessage }}
    </banner>
    <div class="virtual-machine-shell-body">
      <resource-switcher
        v-if="switcherOpen"
        :active-id="target"
        :heading="t('virtualMachines.shell.switcher.heading', { count: switcherItems.length })"
        :items="switcherItems"
        @select="switchVM"
      />
      <div class="virtual-machine-shell-content">
        <banner
          v-if="listLoaded && vm && !isRunning"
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
          v-if="listLoaded && isRunning && shellActivatedFor !== target"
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
          ref="vmShell"
          :key="target"
          class="virtual-machine-shell-component"
          controller="limavm"
          endpoint="shell"
          :target="target"
          :target-running="isRunning"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useStore } from 'vuex';

import Banner from '@pkg/components/Banner.vue';
import ResourceSwitcher from '@pkg/components/ResourceSwitcher.vue';
import TerminalSession from '@pkg/components/TerminalSession.vue';
import { isAppOwned, limaVMStatus } from '@pkg/utils/limaVMStatus';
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

const vmShell = ref<InstanceType<typeof TerminalSession> | null>(null);

const vms = computed<LimaVM[]>(() => store.state.rdd.limaVMs ?? []);

const vm = computed(() => {
  return vms.value.find(item => item.metadata?.namespace === namespace.value && item.metadata?.name === name.value);
});

const isRunning = computed(() => !!vm.value && limaVMStatus(vm.value).state === 'Running');

// The terminal mounts only for this target. It is set when the user opens the
// page with the list's Shell action, clicks Start or "Open a shell", or
// arrives at or switches to a VM that already has a shell session. A switch
// to any other VM clears it.
const shellActivatedFor = ref('');

// Only the list's Shell action asks for a shell on arrival, and only for the
// VM it opened the page for.
const shellRequestedFor = takeShellRequest(target.value) ? target.value : '';

const vmsWatch = watchDetailsResource(store, router, {
  module:    'rdd',
  resource:  'limaVMs',
  isMissing: () => !vm.value,
  onError:   error => store.commit('rdd/SET_ERROR', error),
});
const listLoaded = vmsWatch.loaded;

// Once this page's watch has loaded the VMs, the page opens a shell if the
// list's Shell action asked for one in the current VM. Otherwise, as after a
// switch, it attaches only to an open shell session.
watch(listLoaded, (loaded) => {
  if (loaded && (shellRequestedFor === target.value || vm.value?.status?.shellSessionOpen)) {
    shellActivatedFor.value = target.value;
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
    description: t('virtualMachines.shell.description', { namespace: namespace.value }),
    action:      'VirtualMachineStatusBadge',
    leading:     'ResourceSwitcherToggle',
  });
}, { immediate: true });

const openShell = () => {
  shellActivatedFor.value = target.value;
  nextTick(() => vmShell.value?.focus());
};

// Clicking through VMs in the switcher must not leave a shell in each of
// them. So a switch opens the terminal only when rdd already holds a shell
// session for the new VM. Until this page's watch has loaded the VMs, the
// listLoaded watcher above decides instead.
watch(target, () => {
  if (!listLoaded.value) {
    return;
  }
  shellActivatedFor.value = vm.value?.status?.shellSessionOpen ? target.value : '';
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
.virtual-machine-shell-page {
  flex: 1;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  min-height: 0;
}

.virtual-machine-shell-body {
  flex: 1;
  display: flex;
  min-height: 0;
}

.virtual-machine-shell-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.shell-notice-message {
  align-self: center;
}

.shell-notice-action {
  margin-left: auto;
}

.virtual-machine-shell-component {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
</style>
