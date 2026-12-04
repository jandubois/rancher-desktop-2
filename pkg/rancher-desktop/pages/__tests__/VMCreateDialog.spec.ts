// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { jest } from '@jest/globals';
import { flushPromises, mount } from '@vue/test-utils';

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
const { default: ScriptEditor } = await import('@pkg/components/form/ScriptEditor.vue');

/** Fakes for the dialog's store actions; a test makes `check` fail or never finish. */
const actions = {
  check:       jest.fn<(args: { overlay: string, namespace: string, signal: AbortSignal }) => Promise<void>>(),
  draftDelete: jest.fn<() => Promise<void>>(),
};
const dispatch = jest.fn((action: string, args?: any) => {
  switch (action) {
  case 'rdd/limaVMTemplateCheck':
    return actions.check(args);
  case 'rdd/limaVMTemplateDraftDelete':
    return actions.draftDelete();
  }
  throw new Error(`unexpected action ${ action }`);
});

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
      mocks:      { t: (key: string, args?: Record<string, string>) => (args ? `${ key } ${ JSON.stringify(args) }` : key), $store: { dispatch } },
      directives: { tooltip: {}, 'clean-tooltip': {} },
      stubs:      { t: true },
    },
  });

  listeners['dialog/options'](null, { ...options, ...overrides });
  // Let the check of the opening overlay finish.
  await flushPromises();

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

async function clickCreate(wrapper: Awaited<ReturnType<typeof openDialog>>) {
  await wrapper.find('[data-testid="vm-create-create"]').trigger('click');
  await flushPromises();
}

async function showYAML(wrapper: Awaited<ReturnType<typeof openDialog>>) {
  await wrapper.find('[data-testid="vm-create-mode-yaml"]').trigger('click');
}

async function showForm(wrapper: Awaited<ReturnType<typeof openDialog>>) {
  await wrapper.find('[data-testid="vm-create-mode-form"]').trigger('click');
}

function yamlText(wrapper: Awaited<ReturnType<typeof openDialog>>) {
  return wrapper.findComponent(ScriptEditor).props('modelValue');
}

async function editYAML(wrapper: Awaited<ReturnType<typeof openDialog>>, text: string) {
  wrapper.findComponent(ScriptEditor).vm.$emit('update:modelValue', text);
  await wrapper.vm.$nextTick();
}

/** Let the check's debounce run out, and the check finish. */
async function settleCheck() {
  await jest.advanceTimersByTimeAsync(500);
  await flushPromises();
}

function closePayloads() {
  return send.mock.calls.filter(([channel]) => channel === 'dialog/close').map(([, ...args]) => args);
}

describe('VMCreateDialog', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    send.mockClear();
    dispatch.mockClear();
    actions.check.mockReset().mockResolvedValue();
    actions.draftDelete.mockReset().mockResolvedValue();
  });

  afterEach(() => {
    jest.useRealTimers();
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

  it('shows the Form | YAML control above the Namespace field', async() => {
    const wrapper = await openDialog();
    const mode = wrapper.find('[data-testid="vm-create-mode-yaml"]').element;
    const namespace = wrapper.find('[data-testid="vm-create-namespace"]').element;

    expect(mode.compareDocumentPosition(namespace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('offers the template as the default name', async() => {
    const wrapper = await openDialog();

    expect(wrapper.find('[data-testid="vm-create-name"]').attributes('placeholder')).toEqual('fedora');
    expect(createDisabled(wrapper)).toBe(false);
    await clickCreate(wrapper);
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
    await settleCheck();
    await clickCreate(wrapper);
    expect(closePayloads()).toEqual([[{
      namespace: 'default', createNamespace: false, name: 'my-vm', overlay: 'base: template:fedora\ncpus: 2\nmemory: 4GiB\ndisk: 50GiB\n', running: true,
    }]]);
  });

  it('leaves out the sizes when the platform cannot set them', async() => {
    const wrapper = await openDialog({ supportsSizes: false });

    expect(wrapper.find('[data-testid="vm-create-sizes"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="vm-create-disk"]').exists()).toBe(false);
    await setName(wrapper, 'my-vm');
    await clickCreate(wrapper);
    expect(closePayloads()).toEqual([[{
      namespace: 'default', createNamespace: false, name: 'my-vm', overlay: 'base: template:fedora\n', running: true,
    }]]);
  });

  it('passes the sizes of the other VMs to the sliders', async() => {
    const wrapper = await openDialog();

    expect(wrapper.findComponent(SystemPreferences).props('otherVirtualMachines')).toEqual(options.otherVirtualMachines);
  });

  it('sends no payload on Cancel', async() => {
    const wrapper = await openDialog();

    await wrapper.find('[data-testid="vm-create-cancel"]').trigger('click');
    await flushPromises();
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
    await clickCreate(wrapper);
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
    await clickCreate(wrapper);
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

  describe('YAML mode', () => {
    it('writes the form values into the YAML', async() => {
      const wrapper = await openDialog();

      await wrapper.find('[data-testid="vm-create-template"]').setValue('docker');
      await wrapper.find('[data-testid="vm-create-disk"]').setValue('50');
      await showYAML(wrapper);
      expect(yamlText(wrapper)).toEqual('base: template:docker\ncpus: 2\nmemory: 4GiB\ndisk: 50GiB\n');
      expect(wrapper.find('[data-testid="vm-create-mode-yaml"]').attributes('aria-checked')).toEqual('true');
      expect(wrapper.findComponent({ ref: 'templateField' }).attributes('style')).toContain('display: none');
    });

    it('reads edited values back into the form', async() => {
      const wrapper = await openDialog();

      await showYAML(wrapper);
      await editYAML(wrapper, '# mine\nbase: template:docker\ncpus: 4\nmemory: 8G\ndisk: 60GiB\nmounts: []\n');
      await showForm(wrapper);
      expect(wrapper.find('[data-testid="vm-create-mode-form"]').attributes('aria-checked')).toEqual('true');
      expect(wrapper.find<HTMLInputElement>('[data-testid="vm-create-disk"]').element.value).toEqual('60');
      expect(wrapper.find('[data-testid="vm-create-name"]').attributes('placeholder')).toEqual('docker');
      await settleCheck();
      await clickCreate(wrapper);
      expect(closePayloads()).toEqual([[expect.objectContaining({
        overlay: '# mine\nbase: template:docker\ncpus: 4\nmemory: 8G\ndisk: 60GiB\nmounts: []\n',
      })]]);
    });

    it('disables the Form segment and gives the reason when the form can\'t show a value', async() => {
      const wrapper = await openDialog();

      await showYAML(wrapper);
      await editYAML(wrapper, 'base: ./my.yaml\n');
      const form = wrapper.find('[data-testid="vm-create-mode-form"]');

      expect(form.attributes('disabled')).toBeDefined();
      expect((wrapper.vm).formUnavailable).toEqual('virtualMachines.create.formUnavailable.value {"key":"base","value":"./my.yaml"}');
      await editYAML(wrapper, 'base: [\n');
      expect((wrapper.vm).formUnavailable).toEqual('virtualMachines.create.formUnavailable.syntax');
      await editYAML(wrapper, 'base: template:docker\n');
      expect(form.attributes('disabled')).toBeUndefined();
    });

    it('treats a key with no value as missing', async() => {
      const wrapper = await openDialog();

      await showYAML(wrapper);
      await editYAML(wrapper, 'base: template:fedora\ncpus:\n');
      expect(wrapper.find('[data-testid="vm-create-mode-form"]').attributes('disabled')).toBeUndefined();
      await showForm(wrapper);
      expect(wrapper.vm.overlay).toEqual('base: template:fedora\ncpus: 2\nmemory: 4GiB\ndisk: 100GiB\n');
    });

    it('follows base for the default name', async() => {
      const wrapper = await openDialog();

      await showYAML(wrapper);
      await editYAML(wrapper, 'base: template:docker\n');
      expect(wrapper.find('[data-testid="vm-create-name"]').attributes('placeholder')).toEqual('docker');
      await editYAML(wrapper, 'base: ./my.yaml\n');
      expect(wrapper.find('[data-testid="vm-create-name"]').attributes('placeholder')).toEqual('fedora');
    });

    it('sends the editor text on Create', async() => {
      const wrapper = await openDialog();

      await showYAML(wrapper);
      await editYAML(wrapper, 'base: template:fedora\nmounts: []\n');
      await settleCheck();
      await clickCreate(wrapper);
      expect(closePayloads()).toEqual([[expect.objectContaining({ overlay: 'base: template:fedora\nmounts: []\n' })]]);
    });

    it('skips the check when switching modes without editing', async() => {
      const wrapper = await openDialog();

      await showYAML(wrapper);
      await showForm(wrapper);
      await settleCheck();
      expect(actions.check).toHaveBeenCalledTimes(1);
      expect(createDisabled(wrapper)).toBe(false);
    });
  });

  describe('template check', () => {
    it('checks the opening overlay and disables Create until it passes', async() => {
      let pass = () => {};

      actions.check.mockReturnValue(new Promise<void>((resolve) => {
        pass = resolve;
      }));
      const wrapper = await openDialog();

      expect(actions.check).toHaveBeenCalledWith(expect.objectContaining({ overlay: 'base: template:fedora\ncpus: 2\nmemory: 4GiB\ndisk: 100GiB\n' }));
      expect(createDisabled(wrapper)).toBe(true);
      pass();
      await flushPromises();
      expect(createDisabled(wrapper)).toBe(false);
    });

    it('skips the opening check when there is no template', async() => {
      const wrapper = await openDialog({ templates: { curated: [], all: [] } });

      expect(actions.check).not.toHaveBeenCalled();
      expect(createDisabled(wrapper)).toBe(true);
      expect(wrapper.find('[data-testid="vm-create-template-error"]').exists()).toBe(false);
    });

    it('keeps Create disabled and shows the message when the opening check fails', async() => {
      actions.check.mockRejectedValue(Object.assign(new Error('bad vmType'), { code: 403 }));
      const wrapper = await openDialog();

      expect(createDisabled(wrapper)).toBe(true);
      expect(wrapper.find('[data-testid="vm-create-template-error"]').text()).toEqual('bad vmType');
    });

    it('disables Create from the first change until the check passes', async() => {
      const wrapper = await openDialog();

      await wrapper.find('[data-testid="vm-create-disk"]').setValue('50');
      expect(createDisabled(wrapper)).toBe(true);
      await jest.advanceTimersByTimeAsync(499);
      expect(actions.check).toHaveBeenCalledTimes(1);
      await settleCheck();
      expect(actions.check).toHaveBeenCalledTimes(2);
      expect(actions.check).toHaveBeenLastCalledWith(expect.objectContaining({
        overlay: 'base: template:fedora\ncpus: 2\nmemory: 4GiB\ndisk: 50GiB\n', namespace: 'default',
      }));
      expect(createDisabled(wrapper)).toBe(false);
    });

    it('keeps Create disabled and shows the message when the check fails', async() => {
      const wrapper = await openDialog();
      const body = JSON.stringify({
        message: 'admission webhook "a.example" denied the request: admission webhook "b.example" denied the request: bad memory',
      });

      actions.check.mockRejectedValue(Object.assign(new Error('HTTP-Code: 400'), { body }));
      await showYAML(wrapper);
      await editYAML(wrapper, 'base: template:fedora\nmemory: 4XB\n');
      await settleCheck();
      expect(createDisabled(wrapper)).toBe(true);
      expect(wrapper.find('[data-testid="vm-create-template-error"]').text()).toEqual('bad memory');
    });

    it('clears the failed check\'s message when the overlay changes', async() => {
      const wrapper = await openDialog();

      actions.check.mockRejectedValue(Object.assign(new Error('bad disk'), { code: 403 }));
      await wrapper.find('[data-testid="vm-create-disk"]').setValue('50');
      await settleCheck();
      expect(wrapper.find('[data-testid="vm-create-template-error"]').text()).toEqual('bad disk');
      await wrapper.find('[data-testid="vm-create-disk"]').setValue('60');
      expect(wrapper.find('[data-testid="vm-create-template-error"]').exists()).toBe(false);
    });

    it('clears the failed check\'s message when a disk error blocks the next check', async() => {
      const wrapper = await openDialog();

      actions.check.mockRejectedValue(Object.assign(new Error('bad disk'), { code: 403 }));
      await wrapper.find('[data-testid="vm-create-disk"]').setValue('50');
      await settleCheck();
      await wrapper.find('[data-testid="vm-create-disk"]').setValue('0');
      await settleCheck();
      expect(actions.check).toHaveBeenCalledTimes(2);
      expect(wrapper.find('[data-testid="vm-create-template-error"]').exists()).toBe(false);
    });

    it.each([
      ['an error without a code', new Error('socket hang up')],
      ['a 503', Object.assign(new Error('HTTP-Code: 503'), { code: 503 })],
      ['a 429', Object.assign(new Error('HTTP-Code: 429'), { code: 429 })],
    ])('retries the check after %s', async(_, error) => {
      const wrapper = await openDialog();

      actions.check.mockRejectedValueOnce(error);
      await wrapper.find('[data-testid="vm-create-disk"]').setValue('50');
      await settleCheck();
      expect(wrapper.find('[data-testid="vm-create-template-error"]').text()).toEqual(error.message);
      expect(createDisabled(wrapper)).toBe(true);
      await jest.advanceTimersByTimeAsync(2999);
      expect(actions.check).toHaveBeenCalledTimes(2);
      expect(wrapper.find('[data-testid="vm-create-template-error"]').text()).toEqual(error.message);
      await jest.advanceTimersByTimeAsync(1);
      await flushPromises();
      expect(actions.check).toHaveBeenCalledTimes(3);
      expect(createDisabled(wrapper)).toBe(false);
      expect(wrapper.find('[data-testid="vm-create-template-error"]').exists()).toBe(false);
    });

    it('does not retry a check that failed because of the template', async() => {
      const wrapper = await openDialog();

      actions.check.mockRejectedValue(Object.assign(new Error('HTTP-Code: 403'), { code: 403 }));
      await wrapper.find('[data-testid="vm-create-disk"]').setValue('50');
      await settleCheck();
      await jest.advanceTimersByTimeAsync(10000);
      expect(actions.check).toHaveBeenCalledTimes(2);
      expect(createDisabled(wrapper)).toBe(true);
    });

    it('cancels a waiting retry when the overlay changes', async() => {
      const wrapper = await openDialog();

      actions.check.mockRejectedValueOnce(new Error('socket hang up'));
      await wrapper.find('[data-testid="vm-create-disk"]').setValue('50');
      await settleCheck();
      await wrapper.find('[data-testid="vm-create-disk"]').setValue('60');
      await jest.advanceTimersByTimeAsync(3000);
      await flushPromises();
      expect(actions.check.mock.calls.map(([{ overlay }]) => overlay)).toEqual([
        'base: template:fedora\ncpus: 2\nmemory: 4GiB\ndisk: 100GiB\n',
        'base: template:fedora\ncpus: 2\nmemory: 4GiB\ndisk: 50GiB\n',
        'base: template:fedora\ncpus: 2\nmemory: 4GiB\ndisk: 60GiB\n',
      ]);
    });

    it('skips the check while the YAML does not parse, and shows the syntax error', async() => {
      const wrapper = await openDialog();

      await showYAML(wrapper);
      await editYAML(wrapper, 'base: [\n');
      await settleCheck();
      expect(actions.check).toHaveBeenCalledTimes(1);
      expect(createDisabled(wrapper)).toBe(true);
      expect(wrapper.find('[data-testid="vm-create-template-error"]').text()).not.toEqual('');
    });

    it('checks a VM in its namespace, or in default for a new namespace', async() => {
      const wrapper = await openDialog();

      await wrapper.find('[data-testid="vm-create-namespace"]').setValue('other');
      await wrapper.find('[data-testid="vm-create-disk"]').setValue('50');
      await settleCheck();
      expect(actions.check).toHaveBeenLastCalledWith(expect.objectContaining({ namespace: 'other' }));
      await chooseNewNamespace(wrapper);
      await wrapper.find('[data-testid="vm-create-disk"]').setValue('60');
      await settleCheck();
      expect(actions.check).toHaveBeenLastCalledWith(expect.objectContaining({ namespace: 'default' }));
    });

    it('aborts the older check when the overlay changes again', async() => {
      const wrapper = await openDialog();

      actions.check.mockReturnValue(new Promise(() => {}));
      await wrapper.find('[data-testid="vm-create-disk"]').setValue('50');
      await settleCheck();
      const { signal } = actions.check.mock.calls[1][0];

      expect(signal.aborted).toBe(false);
      await wrapper.find('[data-testid="vm-create-disk"]').setValue('60');
      expect(signal.aborted).toBe(true);
    });
  });

  describe('draft', () => {
    it('is deleted when the options arrive', async() => {
      await openDialog();
      expect(dispatch).toHaveBeenCalledWith('rdd/limaVMTemplateDraftDelete');
    });

    it.each(['create', 'cancel'])('is left for the main window to delete when %s closes the dialog', async(button) => {
      const wrapper = await openDialog();

      await wrapper.find(`[data-testid="vm-create-${ button }"]`).trigger('click');
      await flushPromises();
      expect(closePayloads()).toHaveLength(1);
      expect(actions.draftDelete).toHaveBeenCalledTimes(1);
    });
  });
});
