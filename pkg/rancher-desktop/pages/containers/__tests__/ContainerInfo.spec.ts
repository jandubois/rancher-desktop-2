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

const componentStub = { template: '<div />' };

mockModules({
  '@pkg/components/ContainerInspect.vue': componentStub,
  '@pkg/components/ContainerStats.vue':   componentStub,
  '@pkg/components/LogViewer.vue':        {
    name: 'LogViewer', props: ['url', 'retryOnError', 'formatLine'], methods: { performSearch() {} }, template: '<div />',
  },
  '@pkg/components/TerminalSession.vue':  {
    name: 'TerminalSession', props: ['controller', 'target'], methods: { focus() {} }, template: '<div />',
  },
});

const { default: ContainerInfo } = await import('@pkg/pages/containers/ContainerInfo.vue');

interface TestContainer {
  metadata: { name: string; namespace: string; annotations?: Record<string, string> };
  status: {
    name:              string;
    status:            string;
    shellSessionOpen?: boolean;
    lastAction?:       { action: string; state: string; completedAt: string };
  };
}

function container(name: string, status: string) {
  return reactive<TestContainer>({ metadata: { name: `${ name }-id`, namespace: 'default' }, status: { name, status } });
}

async function mountPage(status: string, {
  hash = '#tab-shell', query = '', others = [] as TestContainer[], requestError = undefined as Error | undefined,
  listed = true, loaded = undefined as TestContainer[] | undefined, shellAction = false, listArrives = Promise.resolve(),
} = {}) {
  const current = container('web', status);
  const containers = listed ? [current, ...others] : others;
  const requestAction = jest.fn((_payload: unknown) => Promise.resolve());
  const store = createStore({
    state:     {
      'container-engine': { containers, error: undefined },
      'rdd-connection':   { config: { getCurrentCluster: () => ({ server: 'https://rdd.test' }) } },
      rdd:                {
        systemConfigMaps: [{
          metadata: { name: 'rdd-controller-manager' },
          data:     { manager: JSON.stringify({ enabledPassthroughs: { engine: ['logs', 'exec'], limavm: ['logs', 'shell'] } }) },
        }],
      },
    },
    mutations: {
      'container-engine/SET_ERROR': (state, error) => {
        state['container-engine'].error = error;
      },
    },
    getters: {
      'i18n/t':                               () => t,
      'container-engine/containerById':       state => (id: string) => state['container-engine'].containers.find((c: TestContainer) => c.metadata.name === id),
      'container-engine/supportsNamespaces':  () => true,
      'container-engine/currentNamespace':    () => 'default',
    },
    actions: {
      'rdd/watchResources':                      () => Promise.resolve(),
      'container-engine/watchResources':         () => Promise.resolve(),
      'container-engine/unwatchResources':       () => Promise.resolve(),
      // Like the real watch, replace the list in the store with the loaded one.
      'container-engine/waitForResources':       async({ state }) => {
        await listArrives;
        state['container-engine'].containers = loaded ?? state['container-engine'].containers;
      },
      // Like the real action, report a failed request through the store and resolve.
      'container-engine/containerRequestAction': ({ commit }, payload) => {
        if (requestError) {
          commit('container-engine/SET_ERROR', { source: 'containers', error: requestError });
        }

        return requestAction(payload);
      },
      'page/setHeader':                          () => {},
      'page/setAction':                          () => {},
      'page/setLeading':                         () => {},
    },
  });
  const router = createRouter({
    history: createMemoryHistory(),
    routes:  [
      { path: '/containers/info/:id', component: ContainerInfo, name: 'container-info' },
      { path: '/Containers', component: componentStub },
    ],
  });

  if (shellAction) {
    requestShell(current.metadata.name);
  }
  await router.push(`/containers/info/${ current.metadata.name }${ query }${ hash }`);
  const wrapper = mount(ContainerInfo, {
    global: {
      plugins:    [store, router],
      mocks:      { t },
      directives: { cleanHtml: {}, cleanTooltip: {} },
      stubs:      { t: true },
    },
  });

  await flushPromises();

  return {
    wrapper, requestAction, current, router, store,
  };
}

/** Switch the page to the container with the given id, as the switcher list does. */
async function switchTo(router: ReturnType<typeof createRouter>, id: string) {
  const { query, hash } = router.currentRoute.value;

  await router.replace({
    name: 'container-info', params: { id }, query, hash,
  });
  await flushPromises();
}

describe('ContainerInfo Shell tab', () => {
  it('is enabled for a stopped container', async() => {
    const { wrapper } = await mountPage('exited', { hash: '#tab-logs' });
    const shellTab = wrapper.findAll('li.tab').find(tab => tab.text() === t('detailsPage.tab.shell'));

    expect(shellTab?.classes()).not.toContain('disabled');
  });

  it('shows the notice instead of the terminal for a stopped container', async() => {
    const { wrapper } = await mountPage('exited');

    expect(wrapper.get('[data-testid="shell-not-running"]').text())
      .toContain(t('terminalSession.notice.notRunning', { name: 'web' }));
    expect(wrapper.findComponent({ name: 'TerminalSession' }).exists()).toBe(false);
  });

  it.each([
    ['exited', 'start', 'terminalSession.notice.start', 'terminalSession.notice.starting'],
    ['paused', 'unpause', 'containerInfo.shellNotice.unpause', 'containerInfo.shellNotice.unpausing'],
  ])('starts a container with status %s by requesting %s', async(status, state, labelKey, pendingKey) => {
    const { wrapper, requestAction, current } = await mountPage(status);
    const button = wrapper.get('[data-testid="shell-start"]');

    expect(button.text()).toBe(t(labelKey));
    await button.trigger('click');
    expect(requestAction).toHaveBeenCalledWith({ container: current, state });
    expect(button.text()).toBe(t(pendingKey));
    expect(button.attributes('disabled')).toBeDefined();
  });

  it('re-enables the button once rdd reports the outcome of the start', async() => {
    const { wrapper, current } = await mountPage('exited');
    const button = wrapper.get('[data-testid="shell-start"]');

    await button.trigger('click');
    current.status.lastAction = { action: 'start', state: 'Failed', completedAt: '2026-12-01T10:00:00Z' };
    await flushPromises();
    expect(button.text()).toBe(t('terminalSession.notice.start'));
    expect(button.attributes('disabled')).toBeUndefined();
  });

  it('re-enables the button once rdd removes the action annotation', async() => {
    const { wrapper, current } = await mountPage('exited');
    const button = wrapper.get('[data-testid="shell-start"]');

    await button.trigger('click');
    current.metadata.annotations = { 'containers.rancherdesktop.io/action': 'start' };
    await flushPromises();
    expect(button.text()).toBe(t('terminalSession.notice.starting'));
    expect(button.attributes('disabled')).toBeDefined();
    current.metadata.annotations = {};
    await flushPromises();
    expect(button.text()).toBe(t('terminalSession.notice.start'));
    expect(button.attributes('disabled')).toBeUndefined();
  });

  it('re-enables the button when the start request fails', async() => {
    const { wrapper } = await mountPage('exited', { requestError: new Error('request refused') });
    const button = wrapper.get('[data-testid="shell-start"]');

    await button.trigger('click');
    await flushPromises();
    expect(button.attributes('disabled')).toBeUndefined();
    expect(wrapper.text()).toContain('request refused');
  });

  it('replaces the terminal with the notice when the container stops', async() => {
    const { wrapper, current } = await mountPage('running', { shellAction: true });

    expect(wrapper.findComponent({ name: 'TerminalSession' }).exists()).toBe(true);
    current.status.status = 'exited';
    await flushPromises();
    expect(wrapper.findComponent({ name: 'TerminalSession' }).exists()).toBe(false);
    expect(wrapper.find('[data-testid="shell-not-running"]').exists()).toBe(true);
  });

  it('keeps a pending start when the user switches away and back', async() => {
    const { wrapper, router } = await mountPage('exited', { others: [container('db', 'exited')] });

    await wrapper.get('[data-testid="shell-start"]').trigger('click');
    await switchTo(router, 'db-id');
    expect(wrapper.get('[data-testid="shell-start"]').text()).toBe(t('terminalSession.notice.start'));
    await switchTo(router, 'web-id');
    expect(wrapper.get('[data-testid="shell-start"]').text()).toBe(t('terminalSession.notice.starting'));
  });

  it.each([
    ['running', 'shell-no-session'],
    ['exited', 'shell-not-running'],
  ])('keeps the Shell tab on a switch to a %s container without a shell', async(status, notice) => {
    const { wrapper, router } = await mountPage('running', { others: [container('db', status)] });

    await switchTo(router, 'db-id');
    expect(router.currentRoute.value.hash).toBe('#tab-shell');
    expect(wrapper.find(`[data-testid="${ notice }"]`).exists()).toBe(true);
    expect(wrapper.findComponent({ name: 'TerminalSession' }).exists()).toBe(false);
  });

  it('opens a shell after a switch only when asked', async() => {
    const { wrapper, router } = await mountPage('running', { others: [container('db', 'running')] });

    await switchTo(router, 'db-id');
    expect(wrapper.get('[data-testid="shell-no-session"]').text())
      .toContain(t('terminalSession.notice.noSession', { name: 'db' }));
    await wrapper.get('[data-testid="shell-open"]').trigger('click');
    expect(wrapper.find('[data-testid="shell-no-session"]').exists()).toBe(false);
    expect(wrapper.findComponent({ name: 'TerminalSession' }).props('target')).toBe('db-id');
  });

  it('doesn\'t open a shell on a switch back to the first container once its shell has ended', async() => {
    const { wrapper, router } = await mountPage('running', { others: [container('db', 'running')], shellAction: true });

    await switchTo(router, 'db-id');
    await switchTo(router, 'web-id');
    expect(wrapper.findComponent({ name: 'TerminalSession' }).exists()).toBe(false);
    expect(wrapper.find('[data-testid="shell-no-session"]').exists()).toBe(true);
  });

  it('opens a shell when Start is clicked after a switch', async() => {
    const db = container('db', 'exited');
    const { wrapper, router } = await mountPage('running', { others: [db] });

    await switchTo(router, 'db-id');
    await wrapper.get('[data-testid="shell-start"]').trigger('click');
    db.status.status = 'running';
    await flushPromises();
    expect(wrapper.findComponent({ name: 'TerminalSession' }).props('target')).toBe('db-id');
  });

  it('reattaches on a switch to a container with an open shell', async() => {
    const db = container('db', 'running');

    db.status.shellSessionOpen = true;
    const { wrapper, router } = await mountPage('running', { others: [db] });

    await switchTo(router, 'db-id');
    expect(wrapper.findComponent({ name: 'TerminalSession' }).props('target')).toBe('db-id');
  });

  it('opens a shell for the list\'s Shell action', async() => {
    const { wrapper } = await mountPage('running', { shellAction: true });

    expect(wrapper.find('[data-testid="shell-not-running"]').exists()).toBe(false);
    expect(wrapper.findComponent({ name: 'TerminalSession' }).props('target')).toBe('web-id');
    expect(wrapper.findComponent({ name: 'TerminalSession' }).props('controller')).toBe('engine');
  });

  it('opens a shell for a click on the Shell tab before the list arrives', async() => {
    const list = Promise.withResolvers<void>();
    const { wrapper } = await mountPage('running', { hash: '#tab-logs', listArrives: list.promise });

    await wrapper.findAll('li.tab').find(tab => tab.text() === t('detailsPage.tab.shell'))!.get('a').trigger('click');
    list.resolve();
    await flushPromises();
    expect(wrapper.findComponent({ name: 'TerminalSession' }).props('target')).toBe('web-id');
  });
});

describe('ContainerInfo restored on its Shell tab', () => {
  it('offers to open a shell when the container has no shell session', async() => {
    const { wrapper } = await mountPage('running');

    expect(wrapper.find('[data-testid="shell-no-session"]').exists()).toBe(true);
    expect(wrapper.findComponent({ name: 'TerminalSession' }).exists()).toBe(false);
  });

  it('attaches to an open shell session', async() => {
    const web = container('web', 'running');

    web.status.shellSessionOpen = true;
    const { wrapper } = await mountPage('running', { loaded: [web] });

    expect(wrapper.findComponent({ name: 'TerminalSession' }).props('target')).toBe('web-id');
  });

  it('doesn\'t open the requested shell in a container the user switched to before the list arrived', async() => {
    const list = Promise.withResolvers<void>();
    const { wrapper, router } = await mountPage('running', {
      others: [container('db', 'running')], shellAction: true, listArrives: list.promise,
    });

    await switchTo(router, 'db-id');
    list.resolve();
    await flushPromises();
    expect(wrapper.findComponent({ name: 'TerminalSession' }).exists()).toBe(false);
    expect(wrapper.find('[data-testid="shell-no-session"]').exists()).toBe(true);
  });

  it('doesn\'t mount the terminal until its own list arrives', async() => {
    const list = Promise.withResolvers<void>();
    const { wrapper, current } = await mountPage('running', { shellAction: true, listArrives: list.promise });

    current.status.shellSessionOpen = true;
    await flushPromises();
    expect(wrapper.findComponent({ name: 'TerminalSession' }).exists()).toBe(false);
    list.resolve();
    await flushPromises();
    expect(wrapper.findComponent({ name: 'TerminalSession' }).props('target')).toBe('web-id');
  });
});

describe('ContainerInfo Logs tab', () => {
  it('streams the container\'s logs from the engine controller', async() => {
    const { wrapper } = await mountPage('running', { hash: '#tab-logs' });
    const viewer = wrapper.getComponent({ name: 'LogViewer' });

    expect(viewer.props('url')).toBe('https://rdd.test/passthrough/engine/logs/web-id');
    expect(viewer.props('retryOnError')).toBe(true);
  });

  it('clears the search term on a container switch', async() => {
    const { wrapper, router } = await mountPage('running', { hash: '#tab-logs', others: [container('db', 'running')] });

    await wrapper.get('[data-testid="search-input"]').setValue('error');
    await switchTo(router, 'db-id');
    expect((wrapper.get('[data-testid="search-input"]').element as HTMLInputElement).value).toBe('');
  });
});

describe('ContainerInfo switcher list', () => {
  const others = [container('db', 'running'), container('cache', 'exited')];
  const listed = (wrapper: Awaited<ReturnType<typeof mountPage>>['wrapper']) => wrapper
    .findAll('[data-testid="resource-switcher-item"]').map(item => item.text());

  it('stays closed unless the route opens it', async() => {
    const { wrapper } = await mountPage('running', { others });

    expect(wrapper.find('[data-testid="resource-switcher"]').exists()).toBe(false);
  });

  it('lists every container without a selection', async() => {
    const { wrapper } = await mountPage('running', { others, query: '?switcher=open' });

    expect(listed(wrapper)).toEqual(['cache', 'db', 'web']);
    expect(wrapper.get('[aria-current="true"]').text()).toBe('web');
  });

  it('lists the selected containers and the current one', async() => {
    const { wrapper } = await mountPage('running', { others, query: '?switcher=open&selected=db-id' });

    expect(listed(wrapper)).toEqual(['db', 'web']);
  });

  it('switches containers in place, keeping the tab and the query', async() => {
    const query = '?switcher=open&selected=db-id';
    const { wrapper, router } = await mountPage('running', { others, query, hash: '#tab-logs' });
    const replace = jest.spyOn(router, 'replace');

    await wrapper.findAll('[data-testid="resource-switcher-item"]').find(item => item.text() === 'db')!.trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenCalled();
    expect(router.currentRoute.value.fullPath).toBe(`/containers/info/db-id${ query }#tab-logs`);
  });
});

describe('ContainerInfo for a deleted container', () => {
  it('opens the Containers list when the container is missing', async() => {
    const { router } = await mountPage('running', { listed: false });

    expect(router.currentRoute.value.path).toBe('/Containers');
  });

  it('stays when the container is listed', async() => {
    const { router } = await mountPage('running', { loaded: [container('web', 'running')] });

    expect(router.currentRoute.value.name).toBe('container-info');
  });

  it('ignores a stale list that still has the container', async() => {
    const { router } = await mountPage('running', { loaded: [] });

    expect(router.currentRoute.value.path).toBe('/Containers');
  });

  it('stays when the container is deleted while the page is open', async() => {
    const { router, store } = await mountPage('running');

    store.state['container-engine'].containers = [];
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('container-info');
  });
});
