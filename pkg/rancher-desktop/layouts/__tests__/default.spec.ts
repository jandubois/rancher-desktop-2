// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { jest } from '@jest/globals';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createStore, mapActions, mapGetters, mapState } from 'vuex';

import mockModules from '@pkg/utils/testUtils/mockModules';
import { t } from '@pkg/utils/testUtils/translations';

const stub = { template: '<div />' };
const ipcHandlers: Record<string, (...args: any[]) => void> = {};

mockModules({
  '@pkg/components/ActionMenu.vue': stub,
  '@pkg/components/Nav.vue':        stub,
  '@pkg/components/StatusBar.vue':  stub,
  '@pkg/components/TheTitle.vue':   stub,
  '@pkg/entry/store':               {
    mapTypedActions: mapActions, mapTypedGetters: mapGetters, mapTypedState: mapState,
  },
  '@pkg/preload/extensions': { default: () => {} },
  '@pkg/utils/ipcRenderer':  {
    ipcRenderer: {
      on:                 (channel: string, handler: (...args: any[]) => void) => {
        ipcHandlers[channel] = handler;
      },
      off:                jest.fn(),
      send:               jest.fn(),
      removeAllListeners: jest.fn(),
    },
  },
});

const { default: Layout } = await import('@pkg/layouts/default.vue');

const ok = () => Promise.resolve();

async function mountLayout(start: string) {
  sessionStorage.clear();
  const router = createRouter({
    history: createMemoryHistory(),
    routes:  ['/General', '/Containers', '/Volumes', '/Images', '/VirtualMachines']
      .map(path => ({ path, component: stub }))
      .concat([
        { path: '/containers/info/:id', component: stub, meta: { rememberInSection: true } } as any,
        { path: '/VirtualMachines/shell/:namespace/:name', component: stub, meta: { rememberInSection: true } } as any,
        { path: '/RancherManager', component: stub },
      ]),
  });
  const store = createStore({
    modules: {
      diagnostics:      { namespaced: true, state: { diagnostics: [] } },
      extensions:       { namespaced: true, getters: { installedExtensions: () => [] }, actions: { fetch: ok } },
      'rdd-connection': { namespaced: true, actions: { fetchConfig: ok } },
      rdd:              {
        namespaced: true, actions: { ensureAppStarted: ok, watchResources: ok, unwatchResources: ok },
      },
      i18n: { namespaced: true, actions: { init: ok } },
    },
  });

  await router.push(start);
  const wrapper = mount(Layout, { global: { plugins: [store, router], mocks: { t } } });

  await flushPromises();

  /** Send the `route` message, as the main process does for a keyboard shortcut */
  async function sendRoute(args: { path?: string, direction?: string }) {
    ipcHandlers.route({}, args);
    await flushPromises();
  }

  return { router, wrapper, sendRoute };
}

describe('default layout keyboard section switching', () => {
  it('opens the remembered page of another section', async() => {
    const { router, wrapper, sendRoute } = await mountLayout('/containers/info/web#tab-logs');

    await sendRoute({ path: '/VirtualMachines' });
    await sendRoute({ path: '/Containers' });
    expect(router.currentRoute.value.fullPath).toBe('/containers/info/web#tab-logs');
    wrapper.unmount();
  });

  it('opens the list of the current section', async() => {
    const { router, wrapper, sendRoute } = await mountLayout('/containers/info/web');

    await sendRoute({ path: '/Containers' });
    expect(router.currentRoute.value.fullPath).toBe('/Containers');
    wrapper.unmount();
  });

  it('steps through the sections from a details page', async() => {
    const { router, wrapper, sendRoute } = await mountLayout('/VirtualMachines/shell/default/web');

    await router.push('/containers/info/web');
    await sendRoute({ direction: 'forward' });
    expect(router.currentRoute.value.fullPath).toBe('/Volumes');
    await sendRoute({ direction: 'back' });
    expect(router.currentRoute.value.fullPath).toBe('/containers/info/web');
    await sendRoute({ direction: 'back' });
    expect(router.currentRoute.value.fullPath).toBe('/General');
    await sendRoute({ direction: 'back' });
    expect(router.currentRoute.value.fullPath).toBe('/VirtualMachines/shell/default/web');
    wrapper.unmount();
  });

  it.each([
    ['forward', '/General'],
    ['back', '/VirtualMachines'],
  ])('moves %s from a page outside the sections to %s', async(direction, expected) => {
    const { router, wrapper, sendRoute } = await mountLayout('/RancherManager');

    await sendRoute({ direction });
    expect(router.currentRoute.value.fullPath).toBe(expected);
    wrapper.unmount();
  });
});
