// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { jest } from '@jest/globals';
import { mount } from '@vue/test-utils';

import mockModules from '@pkg/utils/testUtils/mockModules';

const listeners: Record<string, (event: unknown, args: any) => void> = {};
const send = jest.fn();
const invoke = jest.fn<(channel: string, ...args: any[]) => Promise<any>>();

mockModules({
  '@pkg/utils/ipcRenderer': {
    ipcRenderer: {
      on(channel: string, listener: (event: unknown, args: any) => void) {
        listeners[channel] = listener;
      },
      send,
      invoke,
      removeAllListeners: jest.fn(),
    },
  },
});

const { default: ContainerCreateDialog } = await import('@pkg/pages/ContainerCreateDialog.vue');

const options = {
  namespace: 'default',
  images:    ['nginx:latest', 'alpine:3'],
  existing:  ['taken'],
};

type Wrapper = Awaited<ReturnType<typeof openDialog>>;

async function openDialog(overrides: Record<string, unknown> = {}) {
  const wrapper = mount(ContainerCreateDialog, {
    global: {
      mocks:      { t: (key: string) => key },
      stubs:      { t: true },
      directives: { tooltip: {}, 'clean-tooltip': {} },
    },
  });

  listeners['dialog/options'](null, { ...options, ...overrides });
  await wrapper.vm.$nextTick();

  return wrapper;
}

function field(wrapper: Wrapper, name: string) {
  return wrapper.find<HTMLInputElement>(`[data-testid="container-create-${ name }"]`);
}

function createDisabled(wrapper: Wrapper) {
  return field(wrapper, 'create').attributes('disabled') !== undefined;
}

function closePayloads() {
  return send.mock.calls.filter(([channel]) => channel === 'dialog/close').map(([, ...args]) => args);
}

async function addRow(wrapper: Wrapper, list: string) {
  await field(wrapper, list).find('[data-testid="row-list-add"]').trigger('click');
}

describe('ContainerCreateDialog', () => {
  beforeEach(() => {
    send.mockClear();
    invoke.mockReset();
  });

  it('signals ready after the options arrive', async() => {
    await openDialog();
    expect(send).toHaveBeenCalledWith('dialog/ready');
  });

  it('shows the namespace and suggests the local images', async() => {
    const wrapper = await openDialog();

    expect(field(wrapper, 'namespace').text()).toEqual('default');
    expect(field(wrapper, 'image').attributes('list')).toEqual('container-create-images');
    expect(wrapper.findAll('datalist option').map(option => option.attributes('value'))).toEqual(options.images);
  });

  it('leaves out the namespace when the engine has none', async() => {
    const wrapper = await openDialog({ namespace: undefined });

    expect(field(wrapper, 'namespace').exists()).toBe(false);
  });

  it('disables Create until an image is set', async() => {
    const wrapper = await openDialog();

    expect(createDisabled(wrapper)).toBe(true);
    await field(wrapper, 'image').setValue('nginx');
    expect(createDisabled(wrapper)).toBe(false);
  });

  it('sends the spec on Create', async() => {
    const wrapper = await openDialog();

    await field(wrapper, 'image').setValue('nginx');
    await field(wrapper, 'name').setValue('web');
    await field(wrapper, 'command').setValue('nginx -g "daemon off;"');
    await addRow(wrapper, 'ports');
    await field(wrapper, 'host-port').setValue('8080');
    await field(wrapper, 'container-port').setValue('80');
    await addRow(wrapper, 'env');
    await field(wrapper, 'env-name').setValue('MODE');
    await field(wrapper, 'env-value').setValue('dev');
    await field(wrapper, 'restart').setValue('always');
    await field(wrapper, 'start').find('label').trigger('click');
    await field(wrapper, 'create').trigger('click');
    expect(closePayloads()).toEqual([[{
      spec: {
        image:         'nginx',
        name:          'web',
        namespace:     'default',
        args:          ['nginx', '-g', 'daemon off;'],
        ports:         [{ name: '80/tcp', bindings: [{ hostIP: '', hostPort: '8080' }] }],
        env:           { MODE: 'dev' },
        restartPolicy: 'always',
        state:         'created',
      },
    }]]);
  });

  it('closes without a result on Cancel', async() => {
    const wrapper = await openDialog();

    await field(wrapper, 'cancel').trigger('click');
    expect(closePayloads()).toEqual([[]]);
  });

  it('keeps Create disabled for the name of an existing container', async() => {
    const wrapper = await openDialog();

    await field(wrapper, 'image').setValue('nginx');
    await field(wrapper, 'name').setValue('taken');
    expect(createDisabled(wrapper)).toBe(true);
    expect(wrapper.text()).toContain('containers.create.error.duplicateName');
  });

  it('ignores an empty row, and shows every error of a row once any of its fields is edited', async() => {
    const wrapper = await openDialog();

    await field(wrapper, 'image').setValue('nginx');
    await addRow(wrapper, 'ports');
    expect(createDisabled(wrapper)).toBe(false);
    expect(wrapper.text()).not.toContain('containers.create.error');
    await field(wrapper, 'host-port').setValue('99999');
    expect(createDisabled(wrapper)).toBe(true);
    expect(wrapper.text()).toContain('containers.create.error.port');
    expect(wrapper.text()).toContain('containers.create.error.required');
  });

  it('shows an error only once when two fields of a row have it', async() => {
    const wrapper = await openDialog();

    await addRow(wrapper, 'ports');
    await field(wrapper, 'host-port').setValue('x');
    await field(wrapper, 'container-port').setValue('y');
    expect(wrapper.text().split('containers.create.error.port')).toHaveLength(2);
  });

  it('adds and removes rows', async() => {
    const wrapper = await openDialog();

    await addRow(wrapper, 'env');
    await addRow(wrapper, 'env');
    const names = wrapper.findAll('[data-testid="container-create-env-name"]');

    await names[0].setValue('FIRST');
    await names[1].setValue('SECOND');
    await field(wrapper, 'env').findAll('[data-testid="row-list-remove"]')[0].trigger('click');
    const remaining = wrapper.findAll<HTMLInputElement>('[data-testid="container-create-env-name"]');

    expect(remaining.map(input => input.element.value)).toEqual(['SECOND']);
  });

  it('fills the host folder from Browse', async() => {
    const wrapper = await openDialog();

    invoke.mockResolvedValue('/Users/me/src');
    await addRow(wrapper, 'mounts');
    await field(wrapper, 'mount-browse').trigger('click');
    await new Promise(resolve => setTimeout(resolve));
    expect(invoke).toHaveBeenCalledWith('dialog/pick-directory', undefined);
    expect(field(wrapper, 'mount-source').element.value).toEqual('/Users/me/src');
  });

  it('limits the form height so that the window fits the screen', async() => {
    const wrapper = await openDialog();
    const form = field(wrapper, 'form');
    const stubs: [object, string, number][] = [
      [window.screen, 'availHeight', 1000],
      [window, 'outerHeight', 530],
      [window, 'innerHeight', 500],
      [document.body, 'offsetHeight', 700],
      [form.element, 'offsetHeight', 550],
    ];
    const originals = stubs.map(([target, name]) => [target, name, Object.getOwnPropertyDescriptor(target, name)] as const);

    try {
      for (const [target, name, value] of stubs) {
        Object.defineProperty(target, name, { value, configurable: true });
      }
      await addRow(wrapper, 'env');
      await wrapper.vm.$nextTick();
      // 1000 - 30 (title bar) - 16 (margin) - 150 (rest of the page)
      expect(form.attributes('style')).toContain('max-height: 804px');
    } finally {
      for (const [target, name, descriptor] of originals) {
        if (descriptor) {
          Object.defineProperty(target, name, descriptor);
        } else {
          delete (target as Record<string, unknown>)[name];
        }
      }
    }
  });

  it('keeps the host folder when Browse is cancelled', async() => {
    const wrapper = await openDialog();

    invoke.mockResolvedValue(undefined);
    await addRow(wrapper, 'mounts');
    await field(wrapper, 'mount-source').setValue('/Users/me/old');
    await field(wrapper, 'mount-browse').trigger('click');
    await new Promise(resolve => setTimeout(resolve));
    expect(invoke).toHaveBeenCalledWith('dialog/pick-directory', '/Users/me/old');
    expect(field(wrapper, 'mount-source').element.value).toEqual('/Users/me/old');
  });
});
