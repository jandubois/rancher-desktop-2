import os from 'os';

import { jest } from '@jest/globals';
import { mount } from '@vue/test-utils';
import { createStore } from 'vuex';

import cleanHtmlDirective from '@pkg/plugins/clean-html-directive';
import mockModules from '@pkg/utils/testUtils/mockModules';

const platform = jest.fn(os.platform);

mockModules({
  os:                       { ...os, platform },
  '@pkg/entry/store':       {},
  '@pkg/utils/ipcRenderer': { ipcRenderer: { on: jest.fn(), once: jest.fn(), send: jest.fn() } },
});

const i18n = await import('@pkg/store/i18n');
const preferences = await import('@pkg/store/preferences');
const { default: ApplicationBehavior } = await import('@pkg/components/Preferences/ApplicationBehavior.vue');

describe('ApplicationBehavior', () => {
  function mountWithApp(application: Record<string, string>) {
    const store = createStore({
      modules: {
        i18n:             { namespaced: true, ...i18n } as any,
        preferences:      { namespaced: true, ...preferences } as any,
        rdd:              { namespaced: true, getters: { app: () => ({ metadata: {}, spec: { application } }) } },
        'rdd-connection': { namespaced: true, state: () => ({ config: { makeApiClient: () => ({}) } }) },
      },
    });
    const dispatch = jest.spyOn(store, 'dispatch');
    const wrapper = mount(ApplicationBehavior, {
      global: {
        plugins:    [store, cleanHtmlDirective],
        mocks:      { t: (key: string) => key },
        stubs:      { RdCheckbox: true, t: true },
        directives: { cleanTooltip: {}, tooltip: {} },
      },
    });

    return { wrapper, dispatch };
  }

  it('shows the committed theme and changes it', async() => {
    const { wrapper, dispatch } = mountWithApp({ theme: 'dark' });
    const radio = (value: string) => wrapper.find(`[data-testid="theme-${ value }"]`);

    expect((radio('dark').find('input').element as HTMLInputElement).checked).toBe(true);
    expect((radio('light').find('input').element as HTMLInputElement).checked).toBe(false);

    await radio('light').trigger('click');
    expect(dispatch).toHaveBeenCalledWith('preferences/modify', { key: 'application.theme', value: 'light' });
  });

  it('offers the control style on macOS', async() => {
    platform.mockReturnValue('darwin');
    const { wrapper, dispatch } = mountWithApp({});
    const radio = (value: string) => wrapper.find(`[data-testid="controlStyle-${ value }"]`);

    expect((radio('classic').find('input').element as HTMLInputElement).checked).toBe(true);

    await radio('native').trigger('click');
    expect(dispatch).toHaveBeenCalledWith('preferences/modify', { key: 'application.controlStyle', value: 'native' });
  });

  it('hides the control style on other platforms', () => {
    platform.mockReturnValue('linux');
    const { wrapper } = mountWithApp({});

    expect(wrapper.find('[data-testid="controlStyle"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="theme"]').exists()).toBe(true);
  });
});
