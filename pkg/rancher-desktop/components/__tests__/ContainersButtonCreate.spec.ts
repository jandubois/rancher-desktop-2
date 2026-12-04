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
    mapTypedGetters:   jest.fn(() => ({})),
    mapTypedMutations: jest.fn(() => ({})),
    mapTypedState:     jest.fn(() => ({})),
  },
  '@pkg/utils/ipcRenderer': { ipcRenderer: { invoke } },
});

const { default: ContainersButtonCreate } = await import('@pkg/components/ContainersButtonCreate.vue');

const state = {
  currentNamespace: 'default',
  images:           ['nginx:latest', 'alpine:3', '', undefined, 'nginx:latest'].map(repoTag => ({ status: { repoTag } })),
  containers:       [{ status: { name: 'web' } }, { status: { name: 'db' } }],
};

const result = { spec: { image: 'nginx:latest', name: 'web2', state: 'running' } };

function mountButton(mocks: Record<string, unknown> = {}) {
  return mount(ContainersButtonCreate, { global: { mocks: { t, ...state, ...mocks } } });
}

async function click(mocks: Record<string, unknown>) {
  await mountButton(mocks).get('button').trigger('click');
  await new Promise(resolve => setTimeout(resolve));
}

describe('ContainersButtonCreate', () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it('is disabled until the containers have loaded', () => {
    expect(mountButton({ containers: null }).get('button').attributes('disabled')).toBeDefined();
    expect(mountButton().get('button').attributes('disabled')).toBeUndefined();
  });

  it('opens the dialog with the namespace, tagged images and container names, and creates the container that it returns', async() => {
    const containerCreate = jest.fn(() => Promise.resolve());

    invoke.mockResolvedValue({ opened: true, result });
    await click({ containerCreate });

    expect(invoke).toHaveBeenCalledWith('container-create-dialog', {
      namespace: 'default',
      images:    ['alpine:3', 'nginx:latest'],
      existing:  ['web', 'db'],
    });
    expect(containerCreate).toHaveBeenCalledWith(result);
  });

  it('leaves the namespace undefined when the engine does not support namespaces', async() => {
    invoke.mockResolvedValue({ opened: true });
    await click({ currentNamespace: undefined });

    expect(invoke).toHaveBeenCalledWith('container-create-dialog', expect.objectContaining({ namespace: undefined }));
  });

  it('does not create a container when the dialog is cancelled', async() => {
    const containerCreate = jest.fn(() => Promise.resolve());

    invoke.mockResolvedValue({ opened: true });
    await click({ containerCreate });

    expect(invoke).toHaveBeenCalled();
    expect(containerCreate).not.toHaveBeenCalled();
  });

  it('does not create a container when the click only focuses the open dialog', async() => {
    const containerCreate = jest.fn(() => Promise.resolve());

    invoke.mockResolvedValue({ opened: false });
    await click({ containerCreate });

    expect(containerCreate).not.toHaveBeenCalled();
  });

  it('reports a dialog failure as a containers error', async() => {
    const containerCreate = jest.fn(() => Promise.resolve());
    const SET_ERROR = jest.fn();
    const error = new Error('dialog failed');

    invoke.mockRejectedValue(error);
    await click({ containerCreate, SET_ERROR });

    expect(SET_ERROR).toHaveBeenCalledWith({ source: 'containers', error });
    expect(containerCreate).not.toHaveBeenCalled();
  });
});
