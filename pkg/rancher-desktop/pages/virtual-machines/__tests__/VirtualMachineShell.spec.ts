// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { jest } from '@jest/globals';
import { flushPromises, mount } from '@vue/test-utils';
import { reactive } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createStore } from 'vuex';

import { requestShell } from '@pkg/utils/shellRequest';
import mockModules from '@pkg/utils/testUtils/mockModules';
import { t } from '@pkg/utils/testUtils/translations';

mockModules({
  '@pkg/components/TerminalSession.vue': {
    name: 'TerminalSession', props: ['controller', 'target'], methods: { focus() {} }, template: '<div />',
  },
});

const { default: VirtualMachineShell } = await import('@pkg/pages/virtual-machines/VirtualMachineShell.vue');

const created = { type: 'Created', status: 'True', reason: 'Created' };
const appOwner = {
  apiVersion: 'app.rancherdesktop.io/v1alpha1', kind: 'App', name: 'app', uid: 'app', controller: true,
};

interface TestVM {
  metadata: { namespace: string; name: string; ownerReferences?: (typeof appOwner)[] };
  spec:     { running: boolean };
  status:   { conditions: { type: string; status: string; reason: string }[]; shellSessionOpen?: boolean };
}

function limaVM(namespace: string, name: string, running: boolean) {
  return reactive<TestVM>({ metadata: { namespace, name }, spec: { running }, status: { conditions: [] } });
}

/** Set the VM's spec and conditions to those of a running, starting or stopped VM. */
function setState(vm: TestVM, state: 'Running' | 'Starting' | 'Stopped') {
  vm.spec.running = state !== 'Stopped';
  vm.status.conditions = [created, {
    type: 'Running', status: state === 'Running' ? 'True' : 'False', reason: state === 'Starting' ? 'Starting' : 'Stopped',
  }];
}

function vmIn(namespace: string, name: string, state: 'Running' | 'Starting' | 'Stopped') {
  const vm = limaVM(namespace, name, false);

  setState(vm, state);

  return vm;
}

async function mountPage(current: TestVM, {
  others = [] as TestVM[], query = '', listed = true, loaded = undefined as TestVM[] | undefined,
  shellAction = false, listArrives = Promise.resolve(),
} = {}) {
  const limaVMs = listed ? [current, ...others] : others;
  const setRunning = jest.fn((_payload: unknown) => Promise.resolve());
  const setHeader = jest.fn((_payload: unknown) => {});
  const setLeading = jest.fn((_payload: unknown) => {});
  const store = createStore({
    state:     { rdd: { limaVMs, error: undefined } },
    mutations: { 'rdd/SET_ERROR': () => {} },
    getters:   { 'i18n/t': () => t },
    actions:   {
      'rdd/watchResources':   () => Promise.resolve(),
      'rdd/unwatchResources': () => Promise.resolve(),
      // Like the real watch, replace the list in the store with the loaded one.
      'rdd/waitForResources': async({ state }) => {
        await listArrives;
        state.rdd.limaVMs = loaded ?? state.rdd.limaVMs;
      },
      'rdd/limaVMSetRunning': (_, payload) => setRunning(payload),
      'page/setHeader':       (_, payload) => setHeader(payload),
      'page/setAction':       () => {},
      'page/setLeading':      (_, payload) => setLeading(payload),
    },
  });
  const router = createRouter({
    history: createMemoryHistory(),
    routes:  [
      { path: '/VirtualMachines/shell/:namespace/:name', component: VirtualMachineShell, name: 'virtual-machine-shell' },
      { path: '/VirtualMachines', component: { template: '<div />' } },
    ],
  });

  if (shellAction) {
    requestShell(`${ current.metadata.namespace }/${ current.metadata.name }`);
  }
  await router.push(`/VirtualMachines/shell/${ current.metadata.namespace }/${ current.metadata.name }${ query }#here`);
  const wrapper = mount(VirtualMachineShell, {
    global: {
      plugins:    [store, router],
      mocks:      { t },
      directives: { cleanHtml: {}, cleanTooltip: {} },
      stubs:      { t: true },
    },
  });

  await flushPromises();

  return {
    wrapper, router, store, setRunning, setHeader, setLeading,
  };
}

/** Switch the page to the given VM, as the switcher list does. */
async function switchTo(wrapper: Awaited<ReturnType<typeof mountPage>>['wrapper'], label: string) {
  await wrapper.findAll('[data-testid="resource-switcher-item"]').find(item => item.text() === label)!.trigger('click');
  await flushPromises();
}

const terminalTarget = (wrapper: Awaited<ReturnType<typeof mountPage>>['wrapper']) => {
  const terminal = wrapper.findComponent({ name: 'TerminalSession' });

  return terminal.exists() ? terminal.props('target') : undefined;
};

describe('VirtualMachineShell', () => {
  it('shows the switcher toggle in the header and removes it on unmount', async() => {
    const { wrapper, setHeader, setLeading } = await mountPage(vmIn('a', 'web', 'Running'));

    expect(setHeader).toHaveBeenCalledWith(expect.objectContaining({ title: 'web', leading: 'ResourceSwitcherToggle' }));
    wrapper.unmount();
    expect(setLeading).toHaveBeenCalledWith({ leading: '' });
  });

  it('opens a shell for the list\'s Shell action', async() => {
    const { wrapper } = await mountPage(vmIn('a', 'web', 'Running'), { shellAction: true });

    expect(terminalTarget(wrapper)).toBe('a/web');
    expect(wrapper.findComponent({ name: 'TerminalSession' }).props('controller')).toBe('limavm');
    expect(wrapper.find('[data-testid="shell-no-session"]').exists()).toBe(false);
  });

  describe('switcher list', () => {
    const others = () => [vmIn('a', 'db', 'Running'), vmIn('b', 'cache', 'Stopped')];
    const listed = (wrapper: Awaited<ReturnType<typeof mountPage>>['wrapper']) => wrapper
      .findAll('[data-testid="resource-switcher-item"]').map(item => item.text());
    const groups = (wrapper: Awaited<ReturnType<typeof mountPage>>['wrapper']) => wrapper
      .findAll('[data-testid="resource-switcher-group"]').map(item => item.text());

    it('stays closed unless the route opens it', async() => {
      const { wrapper } = await mountPage(vmIn('a', 'web', 'Running'), { others: others() });

      expect(wrapper.find('[data-testid="resource-switcher"]').exists()).toBe(false);
    });

    it('lists every VM under its namespace when the route doesn\'t select any', async() => {
      const { wrapper } = await mountPage(vmIn('a', 'web', 'Running'), { others: others(), query: '?switcher=open' });

      expect(groups(wrapper)).toEqual(['a', 'b']);
      expect(listed(wrapper)).toEqual(['db', 'web', 'cache']);
      expect(wrapper.get('[aria-current="true"]').text()).toBe('web');
    });

    it('lists the selected VMs and the current one', async() => {
      const { wrapper } = await mountPage(vmIn('a', 'web', 'Running'), { others: others(), query: '?switcher=open&selected=b/cache' });

      expect(listed(wrapper)).toEqual(['web', 'cache']);
    });

    it('switches VMs in place, keeping the query and the hash', async() => {
      const query = '?switcher=open&selected=a/db';
      const { wrapper, router } = await mountPage(vmIn('a', 'web', 'Running'), { others: others(), query });
      const replace = jest.spyOn(router, 'replace');

      await switchTo(wrapper, 'db');
      expect(replace).toHaveBeenCalledWith({
        name:   'virtual-machine-shell',
        params: { namespace: 'a', name: 'db' },
        query:  { switcher: 'open', selected: 'a/db' },
        hash:   '#here',
      });
      expect(router.currentRoute.value.fullPath).toBe(`/VirtualMachines/shell/a/db${ query }#here`);
    });
  });

  describe('shell on a switch', () => {
    it('reattaches on a switch to a VM with an open shell', async() => {
      const db = vmIn('a', 'db', 'Running');

      db.status.shellSessionOpen = true;
      const { wrapper } = await mountPage(vmIn('a', 'web', 'Running'), { others: [db], query: '?switcher=open' });

      await switchTo(wrapper, 'db');
      expect(terminalTarget(wrapper)).toBe('a/db');
    });

    it('opens a shell after a switch only when asked', async() => {
      const { wrapper } = await mountPage(vmIn('a', 'web', 'Running'), { others: [vmIn('a', 'db', 'Running')], query: '?switcher=open' });

      await switchTo(wrapper, 'db');
      expect(terminalTarget(wrapper)).toBeUndefined();
      expect(wrapper.get('[data-testid="shell-no-session"]').text())
        .toContain(t('terminalSession.notice.noSession', { name: 'db' }));
      await wrapper.get('[data-testid="shell-open"]').trigger('click');
      expect(wrapper.find('[data-testid="shell-no-session"]').exists()).toBe(false);
      expect(terminalTarget(wrapper)).toBe('a/db');
    });

    it('doesn\'t open the requested shell in a VM the user switched to before the list arrived', async() => {
      const list = Promise.withResolvers<void>();
      const { wrapper } = await mountPage(vmIn('a', 'web', 'Running'), {
        others: [vmIn('a', 'db', 'Running')], query: '?switcher=open', shellAction: true, listArrives: list.promise,
      });

      await switchTo(wrapper, 'db');
      list.resolve();
      await flushPromises();
      expect(terminalTarget(wrapper)).toBeUndefined();
      expect(wrapper.find('[data-testid="shell-no-session"]').exists()).toBe(true);
    });

    it('doesn\'t open a shell on a switch back to the first VM once its shell has ended', async() => {
      const { wrapper } = await mountPage(vmIn('a', 'web', 'Running'), {
        others: [vmIn('a', 'db', 'Running')], query: '?switcher=open', shellAction: true,
      });

      expect(terminalTarget(wrapper)).toBe('a/web');
      await switchTo(wrapper, 'db');
      await switchTo(wrapper, 'web');
      expect(terminalTarget(wrapper)).toBeUndefined();
      expect(wrapper.find('[data-testid="shell-no-session"]').exists()).toBe(true);
    });
  });

  describe('a VM that is not running', () => {
    it('shows the notice, and its Start button starts the VM', async() => {
      const { wrapper, setRunning } = await mountPage(vmIn('a', 'web', 'Stopped'));

      expect(wrapper.get('[data-testid="shell-not-running"]').text())
        .toContain(t('terminalSession.notice.notRunning', { name: 'web' }));
      expect(terminalTarget(wrapper)).toBeUndefined();
      await wrapper.get('[data-testid="shell-start"]').trigger('click');
      expect(setRunning).toHaveBeenCalledWith({ namespace: 'a', name: 'web', running: true });
    });

    it('opens a shell when Start is clicked after a switch', async() => {
      const db = vmIn('a', 'db', 'Stopped');
      const { wrapper } = await mountPage(vmIn('a', 'web', 'Running'), { others: [db], query: '?switcher=open' });

      await switchTo(wrapper, 'db');
      await wrapper.get('[data-testid="shell-start"]').trigger('click');
      setState(db, 'Running');
      await flushPromises();
      expect(terminalTarget(wrapper)).toBe('a/db');
    });

    it('doesn\'t offer a Start button for the App\'s VM', async() => {
      const vm = vmIn('a', 'rancher-desktop', 'Stopped');

      vm.metadata.ownerReferences = [appOwner];
      const { wrapper } = await mountPage(vm);

      expect(wrapper.find('[data-testid="shell-not-running"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="shell-start"]').exists()).toBe(false);
    });

    it('disables Start while the VM is starting', async() => {
      const vm = vmIn('a', 'web', 'Stopped');
      const { wrapper } = await mountPage(vm);
      const button = wrapper.get('[data-testid="shell-start"]');

      expect(button.text()).toBe(t('terminalSession.notice.start'));
      expect(button.attributes('disabled')).toBeUndefined();
      setState(vm, 'Starting');
      await flushPromises();
      expect(button.text()).toBe(t('terminalSession.notice.starting'));
      expect(button.attributes('disabled')).toBeDefined();
    });

    it('replaces the terminal with the notice while the VM is stopped, and opens a shell once it runs again', async() => {
      const vm = vmIn('a', 'web', 'Running');
      const { wrapper } = await mountPage(vm, { shellAction: true });

      expect(terminalTarget(wrapper)).toBe('a/web');
      setState(vm, 'Stopped');
      await flushPromises();
      expect(terminalTarget(wrapper)).toBeUndefined();
      expect(wrapper.find('[data-testid="shell-not-running"]').exists()).toBe(true);
      setState(vm, 'Running');
      await flushPromises();
      expect(terminalTarget(wrapper)).toBe('a/web');
      expect(wrapper.find('[data-testid="shell-not-running"]').exists()).toBe(false);
    });
  });
});

describe('VirtualMachineShell restored', () => {
  it('offers to open a shell when the VM has no shell session', async() => {
    const { wrapper } = await mountPage(vmIn('a', 'web', 'Running'));

    expect(wrapper.find('[data-testid="shell-no-session"]').exists()).toBe(true);
    expect(terminalTarget(wrapper)).toBeUndefined();
  });

  it('attaches to an open shell session', async() => {
    const web = vmIn('a', 'web', 'Running');

    web.status.shellSessionOpen = true;
    const { wrapper } = await mountPage(vmIn('a', 'web', 'Running'), { loaded: [web] });

    expect(terminalTarget(wrapper)).toBe('a/web');
  });

  it('doesn\'t mount the terminal until its own list arrives', async() => {
    const list = Promise.withResolvers<void>();
    const vm = vmIn('a', 'web', 'Running');

    vm.status.shellSessionOpen = true;
    const { wrapper } = await mountPage(vm, { shellAction: true, listArrives: list.promise });

    expect(terminalTarget(wrapper)).toBeUndefined();
    list.resolve();
    await flushPromises();
    expect(terminalTarget(wrapper)).toBe('a/web');
  });
});

describe('VirtualMachineShell for a deleted VM', () => {
  it('opens the Virtual Machines list when the VM is missing', async() => {
    const { router } = await mountPage(vmIn('a', 'web', 'Running'), { listed: false });

    expect(router.currentRoute.value.path).toBe('/VirtualMachines');
  });

  it('stays when the VM is listed', async() => {
    const { router } = await mountPage(vmIn('a', 'web', 'Running'), { loaded: [vmIn('a', 'web', 'Running')] });

    expect(router.currentRoute.value.name).toBe('virtual-machine-shell');
  });

  it('ignores a stale list that still has the VM', async() => {
    const { router } = await mountPage(vmIn('a', 'web', 'Running'), { loaded: [] });

    expect(router.currentRoute.value.path).toBe('/VirtualMachines');
  });

  it('stays when the VM is deleted while the page is open', async() => {
    const { router, store } = await mountPage(vmIn('a', 'web', 'Running'));

    store.state.rdd.limaVMs = [];
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('virtual-machine-shell');
  });
});
