// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { jest } from '@jest/globals';
import { mount } from '@vue/test-utils';

import mockModules from '@pkg/utils/testUtils/mockModules';

const listeners: Record<string, (event: unknown, args: any) => void> = {};
const send = jest.fn();

mockModules({
  '@pkg/utils/ipcRenderer': {
    ipcRenderer: {
      on(channel: string, listener: (event: unknown, args: any) => void) {
        listeners[channel] = listener;
      },
      send,
      removeAllListeners: jest.fn(),
    },
  },
});

const { default: VMCreateDialog } = await import('@pkg/pages/VMCreateDialog.vue');
const { default: SystemPreferences } = await import('@pkg/components/SystemPreferences.vue');

const options = {
  templates:            { curated: ['docker', 'fedora'], all: ['docker', 'fedora', 'fedora-43'] },
  existing:             ['default/taken', 'other/elsewhere'],
  namespaces:           ['default', 'other'],
  hostCpus:             8,
  hostMemoryGiB:        16,
  otherVirtualMachines: { running: { cpus: 2, memoryInGB: 4 }, stopped: { cpus: 1, memoryInGB: 2 } },
  supportsSizes:        true,
};

async function openDialog(overrides: Record<string, unknown> = {}) {
  const wrapper = mount(VMCreateDialog, {
    global: {
      mocks:      { t: (key: string) => key },
      directives: { tooltip: {}, 'clean-tooltip': {} },
      stubs:      { t: true },
    },
  });

  listeners['dialog/options'](null, { ...options, ...overrides });
  await wrapper.vm.$nextTick();

  return wrapper;
}

async function setName(wrapper: Awaited<ReturnType<typeof openDialog>>, name: string) {
  await wrapper.find('[data-testid="vm-create-name"]').setValue(name);
}

async function chooseNewNamespace(wrapper: Awaited<ReturnType<typeof openDialog>>) {
  const select = wrapper.find('[data-testid="vm-create-namespace"]');

  await select.setValue(select.findAll<HTMLOptionElement>('option').at(-1)?.element.value);
}

function createDisabled(wrapper: Awaited<ReturnType<typeof openDialog>>) {
  return wrapper.find('[data-testid="vm-create-create"]').attributes('disabled') !== undefined;
}

function closePayloads() {
  return send.mock.calls.filter(([channel]) => channel === 'dialog/close').map(([, ...args]) => args);
}

describe('VMCreateDialog', () => {
  beforeEach(() => {
    send.mockClear();
  });

  it('signals ready after the options arrive', async() => {
    await openDialog();
    expect(send).toHaveBeenCalledWith('dialog/ready');
  });

  it('shows the Template field before the Name field', async() => {
    const wrapper = await openDialog();
    const template = wrapper.find('[data-testid="vm-create-template"]').element;
    const name = wrapper.find('[data-testid="vm-create-name"]').element;

    expect(template.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('offers the template as the default name', async() => {
    const wrapper = await openDialog();

    expect(wrapper.find('[data-testid="vm-create-name"]').attributes('placeholder')).toEqual('fedora');
    expect(createDisabled(wrapper)).toBe(false);
    await wrapper.find('[data-testid="vm-create-create"]').trigger('click');
    expect(closePayloads()).toEqual([[expect.objectContaining({ name: 'fedora' })]]);
  });

  it('numbers the default name when a VM already has it', async() => {
    const wrapper = await openDialog({ existing: ['other/fedora'] });

    expect(wrapper.find('[data-testid="vm-create-name"]').attributes('placeholder')).toEqual('fedora-2');
  });

  it('updates the default name when the template changes', async() => {
    const wrapper = await openDialog();

    await wrapper.find('[data-testid="vm-create-template"]').setValue('docker');
    expect(wrapper.find('[data-testid="vm-create-name"]').attributes('placeholder')).toEqual('docker');
  });

  it('falls back to the default name when the typed name is cleared', async() => {
    const wrapper = await openDialog();

    await setName(wrapper, 'my-vm');
    await setName(wrapper, '');
    expect(createDisabled(wrapper)).toBe(false);
    expect(wrapper.text()).not.toContain('virtualMachines.create.error.required');
  });

  it('sends the form values on Create', async() => {
    const wrapper = await openDialog();

    await setName(wrapper, 'my-vm');
    await wrapper.find('[data-testid="vm-create-disk"]').setValue('50');
    await wrapper.find('[data-testid="vm-create-create"]').trigger('click');
    expect(closePayloads()).toEqual([[{
      namespace: 'default', createNamespace: false, name: 'my-vm', template: 'fedora', cpus: 2, memory: 4, disk: 50, running: true,
    }]]);
  });

  it('leaves out the sizes when the platform cannot set them', async() => {
    const wrapper = await openDialog({ supportsSizes: false });

    expect(wrapper.find('[data-testid="vm-create-sizes"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="vm-create-disk"]').exists()).toBe(false);
    await setName(wrapper, 'my-vm');
    await wrapper.find('[data-testid="vm-create-create"]').trigger('click');
    expect(closePayloads()).toEqual([[{
      namespace: 'default', createNamespace: false, name: 'my-vm', template: 'fedora', running: true,
    }]]);
  });

  it('passes the sizes of the other VMs to the sliders', async() => {
    const wrapper = await openDialog();

    expect(wrapper.findComponent(SystemPreferences).props('otherVirtualMachines')).toEqual(options.otherVirtualMachines);
  });

  it('sends no payload on Cancel', async() => {
    const wrapper = await openDialog();

    await wrapper.find('[data-testid="vm-create-cancel"]').trigger('click');
    expect(closePayloads()).toEqual([[]]);
  });

  it('keeps Create disabled for a name used in another namespace', async() => {
    const wrapper = await openDialog();

    await setName(wrapper, 'elsewhere');
    expect(wrapper.find('[data-testid="vm-create-create"]').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('virtualMachines.create.error.duplicate');
  });

  it.each([
    [['default', 'other'], 'default'],
    [['other', 'work'], 'other'],
  ])('selects a namespace from %j by default', async(namespaces, selected) => {
    const wrapper = await openDialog({ namespaces });
    const select = wrapper.find<HTMLSelectElement>('[data-testid="vm-create-namespace"]');

    expect(select.findAll('option').map(option => option.text())).toEqual([...namespaces, 'virtualMachines.create.newNamespace']);
    expect(select.element.value).toEqual(selected);
    expect(wrapper.find('[data-testid="vm-create-new-namespace"]').exists()).toBe(false);
  });

  it('sends the selected namespace on Create', async() => {
    const wrapper = await openDialog();

    await wrapper.find('[data-testid="vm-create-namespace"]').setValue('other');
    await setName(wrapper, 'my-vm');
    await wrapper.find('[data-testid="vm-create-create"]').trigger('click');
    expect(closePayloads()).toEqual([[expect.objectContaining({ namespace: 'other', createNamespace: false })]]);
  });

  it('asks for the name of a new namespace and sends it on Create', async() => {
    const wrapper = await openDialog();

    await setName(wrapper, 'my-vm');
    await chooseNewNamespace(wrapper);
    const field = wrapper.find('[data-testid="vm-create-new-namespace"]');

    expect(field.exists()).toBe(true);
    expect(createDisabled(wrapper)).toBe(true);
    await field.setValue('New_NS');
    expect(createDisabled(wrapper)).toBe(true);
    expect(wrapper.text()).toContain('virtualMachines.create.error.dns1123Label');
    await field.setValue('new-ns');
    expect(createDisabled(wrapper)).toBe(false);
    await wrapper.find('[data-testid="vm-create-create"]').trigger('click');
    expect(closePayloads()).toEqual([[expect.objectContaining({ namespace: 'new-ns', createNamespace: true, name: 'my-vm' })]]);
  });

  it('keeps Create disabled for a new namespace that is already listed', async() => {
    const wrapper = await openDialog();

    await setName(wrapper, 'my-vm');
    await chooseNewNamespace(wrapper);
    await wrapper.find('[data-testid="vm-create-new-namespace"]').setValue('other');
    expect(createDisabled(wrapper)).toBe(true);
    expect(wrapper.text()).toContain('virtualMachines.create.error.namespaceExists');
  });

  it('offers only a new namespace when none is listed', async() => {
    const wrapper = await openDialog({ namespaces: [] });

    expect(wrapper.find('[data-testid="vm-create-new-namespace"]').exists()).toBe(true);
  });
});
