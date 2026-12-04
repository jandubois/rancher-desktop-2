import { jest } from '@jest/globals';
import { nextTick } from 'vue';
import { createStore } from 'vuex';

import mockModules from '@pkg/utils/testUtils/mockModules';

const { '@pkg/utils/ipcRenderer': { ipcRenderer } } = mockModules({
  '@pkg/utils/ipcRenderer': {
    ipcRenderer: {
      send:   jest.fn(),
      on:     jest.fn(),
      invoke: jest.fn(() => Promise.resolve({
        native: false, accent: '', accentText: '', focusRing: '',
      })),
    },
  },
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

  it('sends the committed control style to the main process', async() => {
    const store = createStore({
      state:     () => ({ controlStyle: 'classic' }),
      mutations: { setStyle: (state: { controlStyle: string }, style: string) => { state.controlStyle = style } },
      getters:   { 'preferences/committed': (state: { controlStyle: string }) => ({ application: { controlStyle: state.controlStyle } }) },
      plugins:   appearance.plugins as any,
    });

    expect(ipcRenderer.send).toHaveBeenLastCalledWith('appearance/control-style-change', 'classic');

    store.commit('setStyle', 'native');
    await nextTick();
    expect(ipcRenderer.send).toHaveBeenLastCalledWith('appearance/control-style-change', 'native');
  });

  it('applies the native-controls state on load, on broadcast, and on focus', async() => {
    const root = document.documentElement;
    const settle = () => new Promise(resolve => setTimeout(resolve));
    const invoke = ipcRenderer.invoke as jest.Mock<() => Promise<unknown>>;
    const native = {
      native: true, accent: '#0a5fff', accentText: '#ffffff', focusRing: '#0067f47f',
    };
    const classic = {
      native: false, accent: '', accentText: '', focusRing: '',
    };

    invoke.mockResolvedValue(native);
    createStore({ plugins: appearance.plugins as any });
    await settle();
    expect(root.classList.contains('native-controls')).toBe(true);

    const onBroadcast = (ipcRenderer.on).mock.calls
      .filter(([channel]) => channel === 'appearance/native-controls')
      .at(-1)?.[1] as (event: unknown, state: unknown) => void;

    onBroadcast({}, classic);
    expect(root.classList.contains('native-controls')).toBe(false);

    invoke.mockClear();
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(invoke).toHaveBeenCalledWith('appearance/get-native-controls');
    expect(root.classList.contains('native-controls')).toBe(true);

    // Leave the shared document and mock as other tests expect them.
    appearance.applyNativeControls(root, classic);
    invoke.mockResolvedValue(classic);
  });

  it('marks the document for native controls and clears the mark', () => {
    const root = document.createElement('html');

    appearance.applyNativeControls(root, {
      native: true, accent: '#0a5fff', accentText: '#ffffff', focusRing: '#0067f47f',
    });
    expect(root.classList.contains('native-controls')).toBe(true);
    expect(root.style.getPropertyValue('--accent')).toBe('#0a5fff');
    expect(root.style.getPropertyValue('--accent-text')).toBe('#ffffff');
    expect(root.style.getPropertyValue('--focus-ring')).toBe('#0067f47f');

    appearance.applyNativeControls(root, {
      native: false, accent: '', accentText: '', focusRing: '',
    });
    expect(root.classList.contains('native-controls')).toBe(false);
    expect(root.style.getPropertyValue('--accent')).toBe('');
    expect(root.style.getPropertyValue('--accent-text')).toBe('');
    expect(root.style.getPropertyValue('--focus-ring')).toBe('');
  });
});
