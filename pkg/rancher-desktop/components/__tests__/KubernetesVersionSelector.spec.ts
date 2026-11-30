import { jest } from '@jest/globals';
import { mount } from '@vue/test-utils';
import { createStore } from 'vuex';

import KubernetesVersionSelector from '@pkg/components/KubernetesVersionSelector.vue';

const versions = { '1.30.1': {}, '1.31.2': {}, '1.31.3': {}, '1.32.0': {} };
const channels = { stable: '1.31.3', latest: '1.32.0', 'v1.32': '1.32.0' };

function setup({ version = '1.31.3', enabled = true, locked = false } = {}) {
  const modify = jest.fn();
  const store = createStore({
    getters: {
      'i18n/t':                         () => (key: string) => key,
      'preferences/preferences':        () => ({ kubernetes: { version, enabled } }),
      'preferences/isPreferenceLocked': () => () => locked,
      'kubernetes/k3sVersions':         () => versions,
      'kubernetes/k3sChannels':         () => channels,
    },
    state:   () => ({ network: { offline: false } }),
    actions: {
      'kubernetes/watchResources':   () => {},
      'kubernetes/unwatchResources': () => {},
      'preferences/modify':          (_, payload) => modify(payload),
    },
  });
  const wrapper = mount(KubernetesVersionSelector, {
    global: {
      plugins:    [store],
      config:     { globalProperties: { t: (key: string) => key } },
      components: { t: {} },
      directives: { tooltip: {}, 'clean-tooltip': {} },
    },
  });

  return { wrapper, modify };
}

function options(wrapper: ReturnType<typeof setup>['wrapper']) {
  return wrapper.findAll('option').map(option => option.text());
}

function toggleShowAll(wrapper: ReturnType<typeof setup>['wrapper']) {
  return wrapper.find('label.checkbox-container').trigger('click');
}

describe('KubernetesVersionSelector', () => {
  it('lists only the recommended versions, newest first', () => {
    const { wrapper } = setup();

    expect(wrapper.findAll('optgroup')).toHaveLength(0);
    expect(options(wrapper)).toEqual(['1.32.0 (latest)', '1.31.3 (stable)']);
  });

  it('lists the recommended and other versions in groups once Show all is ticked', async() => {
    const { wrapper } = setup();

    await toggleShowAll(wrapper);
    expect(wrapper.findAll('optgroup').map(group => ({
      label:   group.attributes('label'),
      options: group.findAll('option').map(option => option.text()),
    }))).toEqual([
      { label: 'kubernetesPrefs.version.recommendedVersions', options: ['1.32.0 (latest)', '1.31.3 (stable)'] },
      { label: 'kubernetesPrefs.version.otherVersions', options: ['1.31.2', '1.30.1'] },
    ]);
  });

  it('keeps a saved version outside the recommended set', () => {
    const { wrapper } = setup({ version: '1.30.1' });

    expect(options(wrapper)).toEqual(['1.32.0 (latest)', '1.31.3 (stable)', '1.30.1']);
    expect((wrapper.find('select').element as HTMLSelectElement).value).toBe('1.30.1');
  });

  it('saves the chosen version', async() => {
    const { wrapper, modify } = setup();

    await wrapper.find('select').setValue('1.32.0');
    expect(modify).toHaveBeenCalledTimes(1);
    expect(modify).toHaveBeenCalledWith({ key: 'kubernetes.version', value: '1.32.0' });
  });

  it.each([
    ['Kubernetes is disabled', { enabled: false }],
    ['the version is locked', { locked: true }],
  ])('disables the select and Show all when %s', async(_, state) => {
    const { wrapper } = setup(state);

    expect(wrapper.find('select.select-k8s-version').attributes()).toHaveProperty('disabled');
    await toggleShowAll(wrapper);
    expect(wrapper.findAll('optgroup')).toHaveLength(0);
  });
});
