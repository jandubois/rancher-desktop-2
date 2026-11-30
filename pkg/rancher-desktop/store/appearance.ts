import type { RootState } from '@pkg/entry/store';
import { ipcRenderer } from '@pkg/utils/ipcRenderer';

import type { Plugin } from 'vuex';

// This module doesn't have any state; it exists for its plugin.
export const state = () => ({});
export const mutations = {};

export const plugins: Plugin<RootState>[] = [
  // Tell the main process the App's theme, so every window follows it.
  function(store) {
    store.watch(
      (state, getters) => getters['preferences/committed']?.application?.theme,
      (theme: string | undefined) => {
        if (theme) {
          ipcRenderer.send('appearance/theme-change', theme);
        }
      },
      { immediate: true },
    );
  },
];
