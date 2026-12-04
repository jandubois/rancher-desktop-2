// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';

import { trackSectionPages } from '@pkg/utils/sectionPages';
import mockModules from '@pkg/utils/testUtils/mockModules';
import { t } from '@pkg/utils/testUtils/translations';

const page = { template: '<div />' };
const router = createRouter({
  history: createMemoryHistory(),
  routes:  [
    { path: '/General', component: page },
    { path: '/Containers', component: page },
    { path: '/containers/info/:id', component: page, meta: { rememberInSection: true } },
    { path: '/VirtualMachines', component: page },
  ],
});

mockModules({
  '@pkg/entry/router': { default: router },
  '@pkg/entry/store':  {
    mapTypedGetters: () => ({ preferences: () => ({}), rancherManager: () => undefined }),
    mapTypedState:   () => ({}),
  },
});

const { default: Nav } = await import('@pkg/components/Nav.vue');

const items = [{ route: '/General' }, { route: '/Containers' }, { route: '/VirtualMachines' }];

describe('Nav', () => {
  let stop = () => {};

  beforeEach(async() => {
    sessionStorage.clear();
    await router.push('/General');
    stop = trackSectionPages(router);
  });
  afterEach(() => {
    stop();
  });

  function mountNav() {
    return mount(Nav, {
      props:  { items, extensions: [] },
      global: {
        plugins:    [router],
        mocks:      { t },
        directives: { tooltip: {} },
      },
    });
  }

  const containersLink = (wrapper: ReturnType<typeof mountNav>) => wrapper.get('li[item="/Containers"] a').attributes('href');

  it('links another section to its remembered page', async() => {
    await router.push('/containers/info/web?switcher=open#tab-logs');
    await router.push('/VirtualMachines');
    const wrapper = mountNav();

    await flushPromises();
    expect(containersLink(wrapper)).toBe('/containers/info/web?switcher=open#tab-logs');
  });

  it('links the current section to its list', async() => {
    await router.push('/containers/info/web#tab-logs');
    const wrapper = mountNav();

    await flushPromises();
    expect(containersLink(wrapper)).toBe('/Containers');
  });
});
