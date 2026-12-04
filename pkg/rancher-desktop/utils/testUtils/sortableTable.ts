// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

/**
 * Mount options for tests that render a SortableTable.
 */

import { jest } from '@jest/globals';
import { Dropdown } from 'floating-vue';
import { createStore } from 'vuex';

import { t } from './translations';

import { getters as prefsGetters } from '@pkg/store/prefs';

/**
 * The `global` mount options shared by the specs that render a SortableTable,
 * plus any extra mocks.
 */
export function sortableTableGlobal(mocks: Record<string, unknown> = {}) {
  return {
    components: { VDropdown: Dropdown },
    directives: {
      'clean-html':      {},
      'clean-tooltip':   {},
      'close-popper':    {},
      shortkey:          {},
      tooltip:           {},
      'trim-whitespace': {},
    },
    plugins: [createStore({ getters: { 'i18n/t': () => t } })],
    mocks:   {
      $store: {
        getters:  {
          'i18n/t':                                    t,
          // The real getter over an empty state, so every preference has its default.
          'prefs/get':                                 prefsGetters.get({ data: {} }),
          'resource-fetch/isTooManyItemsToAutoUpdate': false,
          'resource-fetch/manualRefreshIsLoading':     false,
        },
        commit:   jest.fn(),
        dispatch: jest.fn(),
      },
      t,
      ...mocks,
    },
    stubs: {
      T: { template: '<span></span>' },
    },
  };
}
