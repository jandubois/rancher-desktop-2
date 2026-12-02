// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { jest } from '@jest/globals';
import { flushPromises, mount } from '@vue/test-utils';
import { reactive } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createStore } from 'vuex';

import mockModules from '@pkg/utils/testUtils/mockModules';
import { t } from '@pkg/utils/testUtils/translations';

const componentStub = { template: '<div />' };

mockModules({
  '@pkg/components/ContainerInspect.vue': componentStub,
  '@pkg/components/ContainerLogs.vue':    componentStub,
  '@pkg/components/ContainerStats.vue':   componentStub,
  '@pkg/components/TerminalSession.vue':  {
    name: 'TerminalSession', props: ['target'], methods: { focus() {} }, template: '<div />',
  },
});

const { default: ContainerInfo } = await import('@pkg/pages/containers/ContainerInfo.vue');

interface TestContainer {
  metadata: { name: string; namespace: string; annotations?: Record<string, string> };
  status: {
    name:        string;
    status:      string;
    lastAction?: { action: string; state: string; completedAt: string };
  };
}

function container(name: string, status: string) {
  return reactive<TestContainer>({ metadata: { name: `${ name }-id`, namespace: 'default' }, status: { name, status } });
}

async function mountPage(status: string, { hash = '#tab-shell', requestError = undefined as Error | undefined } = {}) {
  const current = container('web', status);
  const requestAction = jest.fn((_payload: unknown) => Promise.resolve());
  const store = createStore({
    state:     { 'container-engine': { error: undefined } },
    mutations: {
      'container-engine/SET_ERROR': (state, error) => {
        state['container-engine'].error = error;
      },
    },
    getters: {
      'i18n/t':                               () => t,
      'container-engine/containerById':       () => (id: string) => (id === current.metadata.name ? current : undefined),
      'container-engine/supportsNamespaces':  () => true,
      'container-engine/currentNamespace':    () => 'default',
    },
    actions: {
      'container-engine/watchResources':         () => Promise.resolve(),
      'container-engine/unwatchResources':       () => Promise.resolve(),
      // Like the real action, report a failed request through the store and resolve.
      'container-engine/containerRequestAction': ({ commit }, payload) => {
        if (requestError) {
          commit('container-engine/SET_ERROR', { source: 'containers', error: requestError });
        }

        return requestAction(payload);
      },
      'page/setHeader':                          () => {},
      'page/setAction':                          () => {},
    },
  });
  const router = createRouter({
    history: createMemoryHistory(),
    routes:  [{ path: '/containers/info/:id', component: ContainerInfo }],
  });

  await router.push(`/containers/info/${ current.metadata.name }${ hash }`);
  const wrapper = mount(ContainerInfo, {
    global: {
      plugins:    [store, router],
      mocks:      { t },
      directives: { cleanHtml: {}, cleanTooltip: {} },
      stubs:      { t: true },
    },
  });

  await flushPromises();

  return { wrapper, requestAction, current };
}

describe('ContainerInfo Shell tab', () => {
  it('is enabled for a stopped container', async() => {
    const { wrapper } = await mountPage('exited', { hash: '#tab-logs' });
    const shellTab = wrapper.findAll('li.tab').find(tab => tab.text() === t('containerInfo.shell'));

    expect(shellTab?.classes()).not.toContain('disabled');
  });

  it('shows the notice instead of the terminal for a stopped container', async() => {
    const { wrapper } = await mountPage('exited');

    expect(wrapper.get('[data-testid="shell-not-running"]').text())
      .toContain(t('containerInfo.shellNotice.notRunning', { name: 'web' }));
    expect(wrapper.findComponent({ name: 'TerminalSession' }).exists()).toBe(false);
  });

  it.each([
    ['exited', 'start', 'containerInfo.shellNotice.start', 'containerInfo.shellNotice.starting'],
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
    expect(button.text()).toBe(t('containerInfo.shellNotice.start'));
    expect(button.attributes('disabled')).toBeUndefined();
  });

  it('re-enables the button once rdd removes the action annotation', async() => {
    const { wrapper, current } = await mountPage('exited');
    const button = wrapper.get('[data-testid="shell-start"]');

    await button.trigger('click');
    current.metadata.annotations = { 'containers.rancherdesktop.io/action': 'start' };
    await flushPromises();
    expect(button.text()).toBe(t('containerInfo.shellNotice.starting'));
    expect(button.attributes('disabled')).toBeDefined();
    current.metadata.annotations = {};
    await flushPromises();
    expect(button.text()).toBe(t('containerInfo.shellNotice.start'));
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
    const { wrapper, current } = await mountPage('running');

    current.status.status = 'exited';
    await flushPromises();
    expect(wrapper.findComponent({ name: 'TerminalSession' }).exists()).toBe(false);
    expect(wrapper.find('[data-testid="shell-not-running"]').exists()).toBe(true);
  });

  it('mounts the terminal for a running container', async() => {
    const { wrapper } = await mountPage('running');

    expect(wrapper.find('[data-testid="shell-not-running"]').exists()).toBe(false);
    expect(wrapper.findComponent({ name: 'TerminalSession' }).props('target')).toBe('web-id');
  });
});
