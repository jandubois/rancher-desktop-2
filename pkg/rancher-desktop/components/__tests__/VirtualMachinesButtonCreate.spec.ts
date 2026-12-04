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
  namespace: 'default', createNamespace: false, name: 'vm', overlay: 'base: template:fedora\n', running: true,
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

  it('opens the dialog with the store\'s templates, VMs, host sizes, VM sizes and namespaces, deletes the draft, then creates the VM it returns', async() => {
    const calls: string[] = [];
    const limaVMTemplateDraftDelete = jest.fn(() => {
      calls.push('delete');

      return Promise.resolve();
    });
    const limaVMCreate = jest.fn(() => {
      calls.push('create');

      return Promise.resolve();
    });

    invoke.mockResolvedValue({ opened: true, result });
    await mountButton({ limaVMCreate, limaVMTemplateDraftDelete }).get('button').trigger('click');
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
    expect(calls).toEqual(['delete', 'create']);
  });

  it('deletes the draft and does not create a VM when the dialog is cancelled', async() => {
    const limaVMTemplateDraftDelete = jest.fn(() => Promise.resolve());
    const limaVMCreate = jest.fn(() => Promise.resolve());

    invoke.mockResolvedValue({ opened: true });
    await mountButton({ limaVMCreate, limaVMTemplateDraftDelete }).get('button').trigger('click');
    await new Promise(resolve => setTimeout(resolve));

    expect(limaVMTemplateDraftDelete).toHaveBeenCalled();
    expect(limaVMCreate).not.toHaveBeenCalled();
  });

  it('leaves the draft alone when the click only focuses the open dialog', async() => {
    const limaVMTemplateDraftDelete = jest.fn(() => Promise.resolve());
    const limaVMCreate = jest.fn(() => Promise.resolve());

    invoke.mockResolvedValue({ opened: false });
    await mountButton({ limaVMCreate, limaVMTemplateDraftDelete }).get('button').trigger('click');
    await new Promise(resolve => setTimeout(resolve));

    expect(limaVMTemplateDraftDelete).not.toHaveBeenCalled();
    expect(limaVMCreate).not.toHaveBeenCalled();
  });

  it('logs a failed draft delete and still creates the VM', async() => {
    const error = new Error('delete failed');
    const limaVMTemplateDraftDelete = jest.fn(() => Promise.reject(error));
    const limaVMCreate = jest.fn(() => Promise.resolve());
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      invoke.mockResolvedValue({ opened: true, result });
      await mountButton({ limaVMCreate, limaVMTemplateDraftDelete }).get('button').trigger('click');
      await new Promise(resolve => setTimeout(resolve));

      expect(consoleError).toHaveBeenCalledWith(expect.any(String), error);
      expect(limaVMCreate).toHaveBeenCalledWith(result);
    } finally {
      consoleError.mockRestore();
    }
  });
});
