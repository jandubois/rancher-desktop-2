// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { jest } from '@jest/globals';
import { flushPromises, mount } from '@vue/test-utils';
import { reactive } from 'vue';

import mockModules from '@pkg/utils/testUtils/mockModules';
import { t } from '@pkg/utils/testUtils/translations';
import { IoRancherdesktopAppV1alpha1RancherManagerSpecEditionEnum as Edition } from '@rdd-client';

const showMessageBox = jest.fn<(channel: string, options: any) => Promise<{ response: number }>>();
const openExternal = jest.fn();
const sendIPC = jest.fn();
const patchRancherManagerSpec = jest.fn<(spec: any) => Promise<void>>();

/** The store getters that the page reads; each test fills them in. */
const getters = reactive<Record<string, any>>({});

mockModules({
  '@pkg/entry/store': {
    mapTypedActions(module: string, props: string[]) {
      const actions: Record<string, (...args: any[]) => any> = {
        patchRancherManagerSpec,
        watchResources:   () => Promise.resolve(),
        unwatchResources: () => Promise.resolve(),
      };

      return Object.fromEntries(props.map(prop => [prop, actions[prop] ?? jest.fn()]));
    },
    mapTypedGetters(module: string, props: string[]) {
      return Object.fromEntries(props.map(prop => [prop, () => getters[prop]]));
    },
  },
  '@pkg/utils/ipcRenderer': {
    ipcRenderer: {
      on:             jest.fn(),
      send:           sendIPC,
      invoke:         showMessageBox,
      removeListener: jest.fn(),
    },
  },
  '@pkg/components/Banner.vue':           { template: '<div class="banner"><slot /></div>' },
  '@pkg/components/BadgeState.vue':       { props: ['label', 'color'], template: '<span>{{ label }}</span>' },
  '@pkg/components/LoadingIndicator.vue': { template: '<section><slot /></section>' },
  '@pkg/components/form/RadioGroup.vue':  { template: '<div />' },
  electron:                               { shell: { openExternal }, clipboard: { writeText: jest.fn() } },
});

const { default: RancherManager } = await import('@pkg/pages/RancherManager.vue');

function condition(type: string, status = 'True') {
  return { type, status, reason: type, message: '', lastTransitionTime: new Date() };
}

function app({ enabled = true, ready = true } = {}) {
  return {
    spec:   { kubernetes: { enabled } },
    status: { conditions: ready ? [condition('Running'), condition('KubernetesReady')] : [condition('Running')] },
  };
}

const versions = [
  { edition: 'community', version: '2.14.9', kubeVersion: '< 1.36.0-0', compatible: true },
  { edition: 'prime', version: '2.15.4', kubeVersion: '< 1.37.0-0', compatible: false },
  { edition: 'community', version: '2.15.3', kubeVersion: '< 1.37.0-0', compatible: true },
  { edition: 'community', version: '2.16.0', kubeVersion: '< 1.38.0-0', compatible: false },
  { edition: 'prime', version: '2.14.10', kubeVersion: '< 1.36.0-0', compatible: false },
];

function rancherManager(spec: Record<string, any> = {}, status: Record<string, any> = {}) {
  return {
    metadata: { name: 'rancher-manager' },
    spec:     { installed: false, ...spec },
    status:   { phase: 'NotInstalled', kubernetesVersion: '1.36.6', versions, ...status },
  };
}

const installedSpec = { installed: true, edition: 'community', version: '2.15.3' };

function mountPage(rm: any, appObject: any = app()) {
  Object.assign(getters, {
    app:            appObject,
    rancherManager: rm,
    k3sVersions:    { '1.35.10': 'v1.35.10+k3s1', '1.36.6': 'v1.36.6+k3s1', '1.37.2': 'v1.37.2+k3s1' },
  });

  return mount(RancherManager, {
    global: {
      mocks:      { t, setHeader: jest.fn() },
      directives: { tooltip: {} },
    },
  });
}

describe('RancherManager', () => {
  beforeEach(() => {
    showMessageBox.mockReset();
    openExternal.mockReset();
    sendIPC.mockReset();
    patchRancherManagerSpec.mockReset().mockResolvedValue();
  });

  describe('page state', () => {
    it.each([
      ['loading', undefined, app(), undefined],
      ['notInstalled', rancherManager(), app({ enabled: false }), 'install-form'],
      ['installed', rancherManager(installedSpec, { phase: 'Installed' }), app({ enabled: false }), 'uninstall'],
      ['notInstalled', rancherManager(), app({ ready: false }), 'install-form'],
      ['installedElsewhere', rancherManager({}, { conditions: [condition('InstalledElsewhere')] }), app(), 'installed-elsewhere'],
      ['installRefused', rancherManager(installedSpec, { message: 'no LAN address' }), app(), 'install-refused'],
      ['starting', rancherManager(installedSpec), app(), 'install-steps'],
      ['notInstalled', rancherManager(), app(), 'install-form'],
      ['installing', rancherManager(installedSpec, { phase: 'Installing', step: 'Rancher' }), app(), 'install-steps'],
      ['installed', rancherManager(installedSpec, { phase: 'Installed' }), app(), 'uninstall'],
      ['uninstalling', rancherManager({}, { phase: 'Uninstalling', step: 'CleanUp' }), app(), 'uninstall-steps'],
    ])('is %s', (state, rm, appObject, testId) => {
      const wrapper = mountPage(rm, appObject);

      expect(wrapper.vm.pageState).toBe(state);
      if (testId) {
        expect(wrapper.find(`[data-testid="${ testId }"]`).exists()).toBe(true);
      }
    });

    it('offers Preferences while Kubernetes is disabled, but not while it starts', () => {
      expect(mountPage(rancherManager(), app({ enabled: false })).find('[data-testid="open-preferences"]').exists()).toBe(true);
      expect(mountPage(rancherManager(), app({ ready: false })).find('[data-testid="open-preferences"]').exists()).toBe(false);
    });

    it('marks the steps before the current one as done', () => {
      const wrapper = mountPage(rancherManager({}, { phase: 'Uninstalling', step: 'CleanUp' }));
      const steps = wrapper.findAll('[data-testid="uninstall-steps"] li');

      expect(steps.map(step => [step.attributes('data-step'), step.attributes('data-state')])).toEqual([
        ['DeleteClusters', 'done'],
        ['RemoveRancher', 'done'],
        ['CleanUp', 'current'],
        ['RemoveCertManager', 'pending'],
      ]);
    });

    it('shows the release list error in place of the form', () => {
      const wrapper = mountPage(rancherManager({}, { versions: [], message: 'index.yaml: 503' }));

      expect(wrapper.find('[data-testid="releases-error"]').text()).toBe('index.yaml: 503');
      expect(wrapper.find('[data-testid="install-form"]').exists()).toBe(false);
    });
  });

  describe('while Kubernetes is off or starting', () => {
    // rdd stops updating Ready while Kubernetes is off or starting, so Ready
    // keeps its last value. That value is True here, and the tests check that
    // the badge doesn't show it.
    const installed = () => rancherManager(installedSpec, {
      phase:             'Installed',
      url:               'https://rancher.example',
      bootstrapPassword: 'secret',
      managedClusters:   [{ name: 'lima-demo' }],
      conditions:        [condition('Ready')],
    });

    function notice(wrapper: ReturnType<typeof mountPage>) {
      return wrapper.find('[data-testid="kubernetes-unavailable"]');
    }

    function badge(wrapper: ReturnType<typeof mountPage>) {
      return wrapper.find('[data-testid="ready-badge"]').text();
    }

    function disabled(wrapper: ReturnType<typeof mountPage>, testId: string) {
      return wrapper.find(`[data-testid="${ testId }"]`).attributes('disabled') !== undefined;
    }

    it('keeps the install form, with its controls disabled, while Kubernetes is off', () => {
      const wrapper = mountPage(rancherManager(), app({ enabled: false }));

      expect(wrapper.find('[data-testid="install-form"]').exists()).toBe(true);
      expect(disabled(wrapper, 'install')).toBe(true);
      expect(disabled(wrapper, 'version-select')).toBe(true);
      expect(wrapper.find('.install-form > div[disabled]').exists()).toBe(true);
      expect(notice(wrapper).text()).toContain(t('rancherManager.kubernetes.offBeforeInstall'));
      expect(notice(wrapper).find('[data-testid="open-preferences"]').exists()).toBe(true);
    });

    it('leaves out the version list and the compatibility warning before Kubernetes has a version', () => {
      const incompatible = versions.map(item => ({ ...item, compatible: false }));
      const wrapper = mountPage(rancherManager({}, { kubernetesVersion: undefined, versions: incompatible }), app({ enabled: false }));

      expect(wrapper.find('[data-testid="install-form"] > p').text()).toBe(t('rancherManager.install.introNoVersion'));
      expect(wrapper.find('[data-testid="version-select"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="no-compatible-version"]').exists()).toBe(false);
      expect(disabled(wrapper, 'install')).toBe(true);
      expect(wrapper.findAll('[data-testid="open-preferences"]')).toHaveLength(1);
      expect(notice(wrapper).find('[data-testid="open-preferences"]').exists()).toBe(true);
    });

    it('says that an edition doesn\'t have any releases, even before Kubernetes has a version', async() => {
      const community = versions.filter(item => item.edition === 'community').map(item => ({ ...item, compatible: false }));
      const wrapper = mountPage(rancherManager({}, { kubernetesVersion: undefined, versions: community }), app({ enabled: false }));

      wrapper.vm.edition = Edition.Prime;
      await wrapper.vm.$nextTick();

      expect(wrapper.find('[data-testid="no-compatible-version"]').text()).toBe(t('rancherManager.install.noReleases'));
    });

    it('offers Preferences only in the notice while Kubernetes is off with a version that the edition doesn\'t support', async() => {
      const wrapper = mountPage(rancherManager({}, { kubernetesVersion: '1.37.2' }), app({ enabled: false }));

      wrapper.vm.edition = Edition.Prime;
      await wrapper.vm.$nextTick();

      expect(wrapper.find('[data-testid="no-compatible-version"]').exists()).toBe(true);
      expect(wrapper.findAll('[data-testid="open-preferences"]')).toHaveLength(1);
      expect(notice(wrapper).find('[data-testid="open-preferences"]').exists()).toBe(true);
    });

    it('keeps the installed view, with its actions disabled, while Kubernetes is off', () => {
      const wrapper = mountPage(installed(), app({ enabled: false }));

      expect(wrapper.find('[data-testid="url"]').text()).toBe('https://rancher.example');
      expect(wrapper.find('[data-testid="managed-clusters"]').exists()).toBe(true);
      expect(disabled(wrapper, 'open-in-browser')).toBe(true);
      expect(disabled(wrapper, 'copy-password')).toBe(true);
      expect(disabled(wrapper, 'uninstall')).toBe(true);
      expect(badge(wrapper)).toBe(t('rancherManager.badge.stopped'));
      expect(notice(wrapper).text()).toContain(t('rancherManager.kubernetes.offWhileInstalled'));
    });

    it('pauses an uninstall at its current step while Kubernetes is off', () => {
      const wrapper = mountPage(rancherManager({}, { phase: 'Uninstalling', step: 'CleanUp' }), app({ enabled: false }));
      const steps = wrapper.findAll('[data-testid="uninstall-steps"] li');

      expect(steps.map(step => [step.attributes('data-step'), step.attributes('data-state')])).toEqual([
        ['DeleteClusters', 'done'],
        ['RemoveRancher', 'done'],
        ['CleanUp', 'paused'],
        ['RemoveCertManager', 'pending'],
      ]);
      expect(badge(wrapper)).toBe(t('rancherManager.badge.paused'));
      expect(notice(wrapper).text()).toContain(t('rancherManager.kubernetes.offDuringUninstall'));
    });

    it('pauses an install while Kubernetes is off', () => {
      const wrapper = mountPage(rancherManager(installedSpec, { phase: 'Installing', step: 'Rancher' }), app({ enabled: false }));

      expect(badge(wrapper)).toBe(t('rancherManager.badge.paused'));
      expect(notice(wrapper).text()).toContain(t('rancherManager.kubernetes.offDuringInstall'));
    });

    it('waits for Kubernetes to start, without offering Preferences', () => {
      const wrapper = mountPage(installed(), app({ ready: false }));

      expect(badge(wrapper)).toBe(t('rancherManager.badge.starting'));
      expect(notice(wrapper).text()).toContain(t('rancherManager.kubernetes.waiting'));
      expect(wrapper.find('[data-testid="open-preferences"]').exists()).toBe(false);
    });

    it.each([
      ['Ready', 'True', 'rancherManager.badge.ready'],
      ['Not Ready', 'False', 'rancherManager.badge.notReady'],
    ])('says %s once Kubernetes runs', (_, status, key) => {
      const wrapper = mountPage(rancherManager(installedSpec, { phase: 'Installed', conditions: [condition('Ready', status)] }));

      expect(badge(wrapper)).toBe(t(key));
      expect(notice(wrapper).exists()).toBe(false);
      expect(disabled(wrapper, 'uninstall')).toBe(false);
    });
  });

  describe('install form', () => {
    function versionOptions(wrapper: ReturnType<typeof mountPage>) {
      return wrapper.findAll('[data-testid="version-select"] option').map(option => option.text());
    }

    it('lists only the compatible versions of the chosen edition, newest first', () => {
      const wrapper = mountPage(rancherManager());

      expect(versionOptions(wrapper)).toEqual(['2.15.3', '2.14.9']);
    });

    it('names the Kubernetes version that the edition\'s newest release supports', async() => {
      const wrapper = mountPage(rancherManager({}, { kubernetesVersion: '1.37.2' }));

      wrapper.vm.edition = Edition.Prime;
      await wrapper.vm.$nextTick();

      expect(wrapper.find('[data-testid="version-select"]').exists()).toBe(false);
      const warning = wrapper.find('[data-testid="no-compatible-version"]').text();

      expect(warning).toContain(t('rancherManager.install.noCompatible', {
        version: '2.15.4', edition: 'Prime', kubernetesVersion: '1.37.2',
      }));
      expect(warning).toContain(t('rancherManager.install.chooseKubernetes', { suggestedVersion: '1.36.6' }));
      expect(wrapper.find('[data-testid="open-preferences"]').exists()).toBe(true);
    });

    it('says that no Kubernetes version fits only once the versions have loaded', async() => {
      const wrapper = mountPage(rancherManager({}, { kubernetesVersion: '1.37.2' }));
      const warning = () => wrapper.find('[data-testid="no-compatible-version"]').text();

      wrapper.vm.edition = Edition.Prime;
      getters.k3sVersions = undefined;
      await wrapper.vm.$nextTick();
      expect(warning()).not.toContain(t('rancherManager.install.noKubernetes'));

      getters.k3sVersions = { '1.37.2': 'v1.37.2+k3s1' };
      await wrapper.vm.$nextTick();
      expect(warning()).toContain(t('rancherManager.install.noKubernetes'));
    });

    it('sends the chosen edition and version', async() => {
      const wrapper = mountPage(rancherManager());

      await wrapper.find('[data-testid="version-select"]').setValue('2.14.9');
      await wrapper.find('[data-testid="install-form"]').trigger('submit');
      expect(patchRancherManagerSpec.mock.calls).toEqual([[{ installed: true, edition: 'community', version: '2.14.9' }]]);
    });

    it('installs the newest compatible version by default', async() => {
      const wrapper = mountPage(rancherManager());

      await wrapper.find('[data-testid="install-form"]').trigger('submit');
      expect(patchRancherManagerSpec.mock.calls).toEqual([[{ installed: true, edition: 'community', version: '2.15.3' }]]);
    });
  });

  it('cancels a refused install', async() => {
    const wrapper = mountPage(rancherManager(installedSpec, { message: 'no LAN address' }));

    await wrapper.find('[data-testid="cancel-install"]').trigger('click');
    expect(patchRancherManagerSpec.mock.calls).toEqual([[{ installed: false }]]);
  });

  it('cancels a requested install that an existing Rancher blocks', async() => {
    const elsewhere = { conditions: [condition('InstalledElsewhere')] };

    expect(mountPage(rancherManager({}, elsewhere)).find('[data-testid="cancel-install"]').exists()).toBe(false);
    const wrapper = mountPage(rancherManager(installedSpec, elsewhere));

    await wrapper.find('[data-testid="cancel-install"]').trigger('click');
    expect(patchRancherManagerSpec.mock.calls).toEqual([[{ installed: false }]]);
  });

  describe('installed', () => {
    const url = 'https://rancher.192.168.17.50.sslip.io';

    it.each([
      ['with', 'p@ss w0rd', `${ url }/dashboard/?setup=p%40ss%20w0rd`],
      ['without', undefined, url],
    ])('opens the URL %s the bootstrap password', async(_, bootstrapPassword, expected) => {
      const wrapper = mountPage(rancherManager(installedSpec, { phase: 'Installed', url, bootstrapPassword }));

      expect(wrapper.find('[data-testid="first-login"]').exists()).toBe(!!bootstrapPassword);
      await wrapper.find('[data-testid="open-in-browser"]').trigger('click');
      expect(openExternal.mock.calls).toEqual([[expected]]);
    });

    describe('uninstall', () => {
      const managedClusters = [{ name: 'lima-demo', nodeVMs: ['vm-1', 'vm-2'] }];

      it('names the managed clusters and node VMs, and doesn\'t uninstall when cancelled', async() => {
        const cancelButton = 1;
        const wrapper = mountPage(rancherManager(installedSpec, { phase: 'Installed', managedClusters }));

        showMessageBox.mockResolvedValue({ response: cancelButton });
        await wrapper.find('[data-testid="uninstall"]').trigger('click');
        await flushPromises();
        expect(showMessageBox).toHaveBeenCalledWith('show-message-box', expect.objectContaining({
          message:   'Uninstall Rancher Manager?',
          detail:    'This deletes 1 managed cluster (lima-demo) and its 2 node VMs, removes Rancher, and cleans up Rancher\'s namespaces and resources.',
          defaultId: cancelButton,
        }));
        expect(patchRancherManagerSpec).not.toHaveBeenCalled();
      });

      it('doesn\'t mention deleting clusters when there are none', async() => {
        const wrapper = mountPage(rancherManager(installedSpec, { phase: 'Installed' }));

        showMessageBox.mockResolvedValue({ response: 1 });
        await wrapper.find('[data-testid="uninstall"]').trigger('click');
        await flushPromises();
        expect(showMessageBox).toHaveBeenCalledWith('show-message-box', expect.objectContaining({
          detail: 'This removes Rancher and cleans up Rancher\'s namespaces and resources.',
        }));
      });

      it('uninstalls once the user confirms', async() => {
        const wrapper = mountPage(rancherManager(installedSpec, { phase: 'Installed', managedClusters }));

        showMessageBox.mockResolvedValue({ response: 0 });
        await wrapper.find('[data-testid="uninstall"]').trigger('click');
        await flushPromises();
        expect(patchRancherManagerSpec.mock.calls).toEqual([[{ installed: false }]]);
      });
    });
  });
});
