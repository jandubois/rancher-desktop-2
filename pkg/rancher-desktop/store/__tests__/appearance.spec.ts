import { jest } from '@jest/globals';
import { nextTick } from 'vue';
import { createStore } from 'vuex';

import mockModules from '@pkg/utils/testUtils/mockModules';

const { '@pkg/utils/ipcRenderer': { ipcRenderer } } = mockModules({
  '@pkg/utils/ipcRenderer': { ipcRenderer: { send: jest.fn() } },
});

const appearance = await import('@pkg/store/appearance');

describe('appearance store', () => {
  it('sends the committed theme to the main process', async() => {
    const store = createStore({
      state:     () => ({ theme: 'dark' }),
      mutations: { setTheme: (state: { theme: string }, theme: string) => { state.theme = theme } },
      getters:   { 'preferences/committed': (state: { theme: string }) => ({ application: { theme: state.theme } }) },
      plugins:   appearance.plugins as any,
    });

    expect(ipcRenderer.send).toHaveBeenLastCalledWith('appearance/theme-change', 'dark');

    store.commit('setTheme', 'light');
    await nextTick();
    expect(ipcRenderer.send).toHaveBeenLastCalledWith('appearance/theme-change', 'light');
    expect(ipcRenderer.send).toHaveBeenCalledTimes(2);
  });
});
