import type { RootState } from '@pkg/entry/store';
import type { NativeControlsState } from '@pkg/typings/electron-ipc';
import { ipcRenderer } from '@pkg/utils/ipcRenderer';

import type { Plugin } from 'vuex';

// This module doesn't have any state; it exists for its plugins.
export const state = () => ({});
export const mutations = {};

/**
 * Mark the document for native-looking form controls, or clear the mark.
 * `_native-controls.scss` styles the controls from the `native-controls` class
 * and the `--accent`, `--accent-text` and `--focus-ring` custom properties.
 */
export function applyNativeControls(root: HTMLElement, state: NativeControlsState) {
  root.classList.toggle('native-controls', state.native);
  if (state.native) {
    root.style.setProperty('--accent', state.accent);
    root.style.setProperty('--accent-text', state.accentText);
    root.style.setProperty('--focus-ring', state.focusRing);
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-text');
    root.style.removeProperty('--focus-ring');
  }
}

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
  // Tell the main process the App's control style, so every window follows it.
  function(store) {
    store.watch(
      (state, getters) => getters['preferences/committed']?.application?.controlStyle,
      (controlStyle: string | undefined) => {
        if (controlStyle) {
          ipcRenderer.send('appearance/control-style-change', controlStyle);
        }
      },
      { immediate: true },
    );
  },
  // Apply the native-controls state when the window loads, whenever the main
  // process broadcasts a change, and whenever the window gains focus.  Electron
  // doesn't report an accent color change on macOS, so the window asks again
  // on focus.
  function() {
    const update = async() => {
      try {
        applyNativeControls(document.documentElement, await ipcRenderer.invoke('appearance/get-native-controls'));
      } catch (ex) {
        console.error('Failed to get the native controls state:', ex);
      }
    };

    ipcRenderer.on('appearance/native-controls', (_event, state) => {
      applyNativeControls(document.documentElement, state);
    });
    window.addEventListener('focus', update);
    update();
  },
];
