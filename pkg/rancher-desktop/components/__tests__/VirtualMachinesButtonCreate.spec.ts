// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { jest } from '@jest/globals';
import { mount } from '@vue/test-utils';

import mockModules from '@pkg/utils/testUtils/mockModules';
import { t } from '@pkg/utils/testUtils/translations';

const invoke = jest.fn<(...args: any[]) => Promise<any>>();

mockModules({
  '@pkg/entry/store': {
    mapTypedActions:   jest.fn(() => ({})),
    mapTypedMutations: jest.fn(() => ({})),
    mapTypedState:     jest.fn(() => ({})),
  },
  '@pkg/utils/ipcRenderer': { ipcRenderer: { invoke } },
});

const { default: VirtualMachinesButtonCreate } = await import('@pkg/components/VirtualMachinesButtonCreate.vue');

function template(path: string) {
  return { metadata: { annotations: { 'lima.rancherdesktop.io/template-path': path } } };
}

const state = {
  limaTemplates: [template('ubuntu.yaml'), template('fedora.yaml'), template('ubuntu-24.04.yaml'), template('_images/ubuntu.yaml')],
  limaVMs:       [
    // The App's own VM. Unlike the Preferences page, the create dialog counts
    // it among the other VMs.
    { metadata: { namespace: 'a', name: 'one', ownerReferences: [{ kind: 'App', controller: true }] }, spec: { running: true }, status: { cpus: 2, memory: '4Gi', conditions: [{ type: 'Created', status: 'True' }] } },
    { metadata: { namespace: 'b', name: 'two' }, spec: { running: false }, status: { cpus: 1, memory: '2Gi', conditions: [{ type: 'Created', status: 'True' }] } },
  ],
  hostInfos:     [{ status: { cpus: 8, memory: '16Gi' } }],
  namespaces:    ['work', 'kube-system', 'default', 'rdd-system', 'lima-templates'].map(name => ({ metadata: { name } })),
};

const result = {
  namespace: 'default', createNamespace: false, name: 'vm', template: 'fedora', running: true,
};

function mountButton(mocks: Record<string, unknown> = {}) {
  return mount(VirtualMachinesButtonCreate, { global: { mocks: { t, ...state, ...mocks } } });
}

describe('VirtualMachinesButtonCreate', () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it('is disabled until the template library has loaded', () => {
    expect(mountButton({ limaTemplates: undefined }).get('button').attributes('disabled')).toBeDefined();
    expect(mountButton().get('button').attributes('disabled')).toBeUndefined();
  });

  it('opens the dialog with the store\'s templates, VMs, host sizes, VM sizes and namespaces, and creates the VM it returns', async() => {
    const limaVMCreate = jest.fn(() => Promise.resolve());

    invoke.mockResolvedValue(result);
    await mountButton({ limaVMCreate }).get('button').trigger('click');
    await new Promise(resolve => setTimeout(resolve));

    expect(invoke).toHaveBeenCalledWith('vm-create-dialog', {
      templates:            { curated: ['fedora', 'ubuntu'], all: ['fedora', 'ubuntu', 'ubuntu-24.04'] },
      existing:             ['a/one', 'b/two'],
      namespaces:           ['default', 'work'],
      hostCpus:             8,
      hostMemoryGiB:        16,
      otherVirtualMachines: { running: { cpus: 2, memoryInGB: 4 }, stopped: { cpus: 1, memoryInGB: 2 } },
      supportsSizes:        process.platform !== 'win32',
    });
    expect(limaVMCreate).toHaveBeenCalledWith(result);
  });

  it('creates nothing when the dialog is cancelled', async() => {
    const limaVMCreate = jest.fn(() => Promise.resolve());

    invoke.mockResolvedValue(undefined);
    await mountButton({ limaVMCreate }).get('button').trigger('click');
    await new Promise(resolve => setTimeout(resolve));

    expect(invoke).toHaveBeenCalled();
    expect(limaVMCreate).not.toHaveBeenCalled();
  });
});
