// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { jest } from '@jest/globals';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter, createWebHashHistory } from 'vue-router';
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

  describe('back button', () => {
    const page = { template: '<div />' };

    /** Visit the paths in order with the app's hash history, then click Back */
    async function clickBack(paths: string[]) {
      // Start from an entry without vue-router's history state, as a new window does.
      window.history.replaceState(null, '', '/');
      const store = createStore({ modules: { page: { namespaced: true, state: { title: 'web' } } } });
      const router = createRouter({
        history: createWebHashHistory(),
        routes:  [
          { path: '/VirtualMachines', component: page },
          { path: '/Containers', component: page },
          { path: '/containers/info/:id', component: page },
        ],
      });

      // Replace the first page, so that it doesn't have a previous entry.
      await router.replace(paths[0]);
      for (const path of paths.slice(1)) {
        await router.push(path);
      }
      const previous = router.options.history.state.back;
      const back = jest.spyOn(router, 'back');
      const wrapper = mount(TheTitle, {
        global: {
          plugins:    [store, router],
          mocks:      { t },
          directives: { tooltip: {} },
        },
      });

      await flushPromises();
      await wrapper.get('[data-test="back-btn"]').trigger('click');
      await flushPromises();

      return { router, back, previous };
    }

    it('goes back when the previous page is in the same section', async() => {
      const { back, previous } = await clickBack(['/Containers', '/containers/info/web#tab-logs']);

      expect(previous).toBe('/Containers');
      expect(back).toHaveBeenCalled();
    });

    it('opens the section list when the previous page is in another section', async() => {
      const { router, back } = await clickBack(['/VirtualMachines', '/containers/info/web#tab-logs']);

      expect(back).not.toHaveBeenCalled();
      expect(router.currentRoute.value.path).toBe('/Containers');
    });

    it('opens the section list when there is no previous page', async() => {
      const { router, back, previous } = await clickBack(['/containers/info/web']);

      expect(previous).toBeNull();
      expect(back).not.toHaveBeenCalled();
      expect(router.currentRoute.value.path).toBe('/Containers');
    });
  });
});
