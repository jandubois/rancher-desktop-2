// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { jest } from '@jest/globals';
import { flushPromises, shallowMount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createStore } from 'vuex';

import mockModules from '@pkg/utils/testUtils/mockModules';
import { switchableT, t } from '@pkg/utils/testUtils/translations';

const viewTableStub = {
  name:     'ViewTable',
  props:    { headers: Array },
  template: '<table />',
};

mockModules({
  '@pkg/components/TableViews/ViewTable.vue': viewTableStub,
  '@pkg/entry/store':                         { mapTypedState: () => ({}) },
  '@pkg/utils/ipcRenderer':                   { ipcRenderer: { on: jest.fn(), send: jest.fn(), removeListener: jest.fn() } },
});

const { default: VolumeFiles } = await import('@pkg/pages/volumes/files/_name.vue');

describe('volume files', () => {
  /** Mount the page for the given volume name, translating with the given t. */
  function mountPage(name: string, translate: typeof t) {
    return shallowMount(VolumeFiles, {
      global: {
        mocks: {
          $route:  { params: { name }, query: {} },
          $router: { currentRoute: { value: { path: `/volumes/files/${ name }` } }, replace: jest.fn() },
          $store:  { state: { 'container-engine': { volumes: [] } }, dispatch: jest.fn(() => Promise.resolve()) },
          t:       translate,
        },
        stubs: { Banner: { template: '<div class="banner"><slot /></div>' } },
      },
    });
  }

  it('shows an error instead of loading forever for an invalid volume name', async() => {
    const wrapper = mountPage('no/such volume', t);

    await nextTick();
    expect(wrapper.find('.banner').text()).toContain(t('volumes.files.invalidVolumeName', { name: 'no/such volume' }));
    expect(wrapper.findComponent({ name: 'LoadingIndicator' }).exists()).toBe(false);
  });

  it('shows its error in the current locale', async() => {
    const { t: tt, switchLocale } = switchableT();
    const wrapper = mountPage('no/such volume', tt);

    await switchLocale();
    expect(wrapper.text()).toContain(tt('volumes.files.invalidVolumeName', { name: 'no/such volume' }));
  });

  it('translates its headers after a locale switch', async() => {
    const { t: tt, switchLocale } = switchableT();
    const wrapper = mountPage('data', tt);

    // Show the file table instead of the loading indicator.
    await wrapper.setData({ isLoading: false });
    await switchLocale();
    expect(wrapper.getComponent(viewTableStub).props('headers'))
      .toContainEqual(expect.objectContaining({ label: tt('volumes.files.table.header.modified') }));
    wrapper.unmount();
  });
});

describe('volume files for a deleted volume', () => {
  const volume = (name: string) => ({ status: { name } });

  /** Mount the page for the volume "data" */
  async function mountPage({ listed = true, loaded = undefined as ReturnType<typeof volume>[] | undefined } = {}) {
    const store = createStore({
      state:   { 'container-engine': { volumes: listed ? [volume('data')] : [] } },
      actions: {
        'container-engine/watchResources':   () => Promise.resolve(),
        'container-engine/unwatchResources': () => Promise.resolve(),
        // Like the real watch, replace the list in the store with the loaded one.
        'container-engine/waitForResources': ({ state }) => {
          state['container-engine'].volumes = loaded ?? state['container-engine'].volumes;

          return Promise.resolve();
        },
        'page/setHeader': () => {},
      },
    });
    const router = createRouter({
      history: createMemoryHistory(),
      routes:  [
        { path: '/volumes/files/:name', component: VolumeFiles, name: 'volumes-files-name' },
        { path: '/Volumes', component: { template: '<div />' } },
      ],
    });

    await router.push('/volumes/files/data');
    const wrapper = shallowMount(VolumeFiles, { global: { plugins: [store, router], mocks: { t } } });

    await flushPromises();

    return { wrapper, router, store };
  }

  it('opens the Volumes list when the volume is missing', async() => {
    const { router } = await mountPage({ listed: false });

    expect(router.currentRoute.value.path).toBe('/Volumes');
  });

  it('stays when the volume is listed', async() => {
    const { router } = await mountPage({ loaded: [volume('data')] });

    expect(router.currentRoute.value.name).toBe('volumes-files-name');
  });

  it('ignores a stale list that still has the volume', async() => {
    const { router } = await mountPage({ loaded: [] });

    expect(router.currentRoute.value.path).toBe('/Volumes');
  });

  it('stays when the volume is deleted while the page is open', async() => {
    const { router, store } = await mountPage();

    store.state['container-engine'].volumes = [];
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('volumes-files-name');
  });
});

describe('volume files columns', () => {
  const { methods } = VolumeFiles as any;
  const headers = (VolumeFiles as any).computed.headers.call({
    ...methods,
    t: (key: string) => key,
  });
  const header = (name: string) => headers.find((h: { name: string }) => h.name === name);

  it('gives the size that the cell shows', () => {
    expect(header('size').value({ isDirectory: true, size: 4096 })).toBe('-');
    expect(header('size').value({ isDirectory: false, size: 1536 })).toBe('1.5 KB');
  });

  it('gives the date that the cell shows', () => {
    const modified = new Date(2026, 0, 2, 3, 4, 5);

    expect(header('modified').value({ modified })).toBe(modified.toLocaleString());
  });
});
