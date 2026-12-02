// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createStore } from 'vuex';

import TheTitle from '@pkg/components/TheTitle.vue';
import { t } from '@pkg/utils/testUtils/translations';

describe('TheTitle', () => {
  it('names the back button on a child page', async() => {
    const store = createStore({ modules: { page: { namespaced: true, state: { title: 'web' } } } });
    const router = createRouter({
      history: createMemoryHistory(),
      routes:  [{ path: '/containers/info/:id', component: { template: '<div />' } }],
    });

    await router.push('/containers/info/web');
    const wrapper = mount(TheTitle, {
      global: {
        plugins:    [store, router],
        mocks:      { t },
        directives: { tooltip: {} },
      },
    });

    await flushPromises();
    expect(wrapper.get('[data-test="back-btn"]').attributes('aria-label')).toBe('Back');
  });
});
