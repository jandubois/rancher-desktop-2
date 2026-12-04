// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { createStore } from 'vuex';

import * as page from '@pkg/store/page';

describe('page store', () => {
  it('resets the leading component when a page sets its header without one', async() => {
    const store = createStore({ modules: { page: { namespaced: true, ...page } } });

    await store.dispatch('page/setHeader', { title: 'web', leading: 'ResourceSwitcherToggle' });
    expect(store.state.page.leading).toBe('ResourceSwitcherToggle');
    await store.dispatch('page/setHeader', { title: 'Containers' });
    expect(store.state.page.leading).toBe('');
  });
});
