// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { jest } from '@jest/globals';
import { createStore } from 'vuex';

import * as actionMenu from '@pkg/store/action-menu';

describe('action-menu store', () => {
  it('runs the bulk handler once for the selection on an alternate-key click', async() => {
    const store = createStore({ modules: { 'action-menu': { namespaced: true, ...actionMenu } } });
    const bulk = jest.fn();
    const single = jest.fn();
    const resources = ['a', 'b'].map(id => ({ id, deleteRow: single, deleteRows: bulk }));

    store.commit('action-menu/show', { resources });
    await store.dispatch('action-menu/execute', {
      action: { action: 'deleteRow', bulkAction: 'deleteRows' },
      opts:   { alt: true },
    });

    expect(bulk).toHaveBeenCalledWith(resources);
    expect(single).not.toHaveBeenCalled();
  });
});
