import { jest } from '@jest/globals';
import { mount } from '@vue/test-utils';
import { createStore } from 'vuex';

import VirtualMachineHypervisor from '@pkg/components/Preferences/VirtualMachineHypervisor.vue';
import cleanHtmlDirective from '@pkg/plugins/clean-html-directive';
import mockModules from '@pkg/utils/testUtils/mockModules';

mockModules({
  '@pkg/entry/store': {},
});

describe('VirtualMachineHypervisor', () => {
  const defaultVMTypes = [
    { name: 'vz', available: true, reason: '' },
    { name: 'qemu', available: true, reason: '' },
    { name: 'krunkit', available: false, reason: 'krunkit is not installed' },
  ];

  function makeStore({
    vmType = undefined as string | undefined,
    vmTypes = defaultVMTypes,
    locked = new Set<string>(),
  } = {}) {
    const modify = jest.fn();

    const store = createStore({
      modules: {
        i18n: {
          namespaced: true,
          getters:    { t: () => (key: string) => key },
        },
        preferences: {
          namespaced: true,
          getters:    {
            preferences:        () => ({ virtualMachine: { vmType } }),
            isPreferenceLocked: () => (key: string) => locked.has(key),
          },
          actions: { modify },
        },
        rdd: {
          namespaced: true,
          state:      () => ({ hostInfos: [{ status: { vmTypes } }] }),
          actions:    { watchResources: jest.fn(), unwatchResources: jest.fn() },
        },
      },
    });

    return { store, modify };
  }

  function mountWith(store: ReturnType<typeof makeStore>['store']) {
    return mount(VirtualMachineHypervisor, {
      global: {
        plugins:    [store, cleanHtmlDirective],
        stubs:      { t: true },
        directives: { cleanTooltip: {} },
        // Child form components call the global `t` that the i18n plugin installs.
        config:     { globalProperties: { t: (key: string) => key } },
      },
    });
  }

  function radios(wrapper: ReturnType<typeof mountWith>) {
    return wrapper.findAll<HTMLInputElement>('input[type="radio"]');
  }

  test('lists the types in the order HostInfo gives them', () => {
    const { store } = makeStore();
    const wrapper = mountWith(store);

    expect(radios(wrapper).map(radio => radio.element.value)).toEqual(['vz', 'qemu', 'krunkit']);
  });

  test('selects the first type when vmType is unset', () => {
    const { store } = makeStore({ vmTypes: [defaultVMTypes[1], defaultVMTypes[0]] });
    const wrapper = mountWith(store);

    expect(radios(wrapper).map(radio => radio.element.checked)).toEqual([true, false]);
  });

  test('selects the type that vmType names', () => {
    const { store } = makeStore({ vmType: 'qemu' });
    const wrapper = mountWith(store);

    expect(radios(wrapper).map(radio => radio.element.checked)).toEqual([false, true, false]);
  });

  test('disables an unavailable type and shows the reason', () => {
    const { store } = makeStore();
    const wrapper = mountWith(store);

    expect(radios(wrapper).map(radio => radio.element.disabled)).toEqual([false, false, true]);
    const reasons = wrapper.findAll('[data-test="unavailableReason"]');

    expect(reasons.map(reason => reason.text())).toEqual(['krunkit is not installed']);
  });

  test('dispatches modify when the user picks a type', async() => {
    const { store, modify } = makeStore();
    const wrapper = mountWith(store);

    await wrapper.findAll('.radio-container')[1].trigger('click');

    expect(modify).toHaveBeenCalledWith(expect.anything(), { key: 'virtualMachine.vmType', value: 'qemu' });
  });

  test('disables every type when the preference is locked', () => {
    const { store } = makeStore({ locked: new Set(['virtualMachine.vmType']) });
    const wrapper = mountWith(store);

    expect(radios(wrapper).map(radio => radio.element.disabled)).toEqual([true, true, true]);
  });
});
