// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { jest } from '@jest/globals';
import { flushPromises, mount } from '@vue/test-utils';
import { createStore } from 'vuex';

import * as actionMenu from '@pkg/store/action-menu';
import { limaVMStatus } from '@pkg/utils/limaVMStatus';
import { takeShellRequest } from '@pkg/utils/shellRequest';
import { fieldsFor } from '@pkg/utils/table-views/fields';
import { applyQueryExpression } from '@pkg/utils/table-views/filter-rows';
import { parseQueryExpression } from '@pkg/utils/table-views/query';
import mockModules from '@pkg/utils/testUtils/mockModules';
import { sortableTableGlobal } from '@pkg/utils/testUtils/sortableTable';
import { switchableT, t } from '@pkg/utils/testUtils/translations';

const componentStub = { template: '<div />' };

mockModules({
  '@pkg/components/Banner.vue': componentStub,
  '@pkg/entry/store':           {
    mapTypedActions:   jest.fn(() => ({})),
    mapTypedMutations: jest.fn(() => ({})),
    mapTypedState:     jest.fn(() => ({})),
  },
  '@pkg/utils/ipcRenderer': { ipcRenderer: { invoke: jest.fn() } },
});

const { default: VirtualMachines } = await import('@pkg/pages/VirtualMachines.vue');
const { default: TableViewControls } = await import('@pkg/components/TableViews/TableViewControls.vue');

function condition(type: string, status: string, reason: string, message = '') {
  return {
    type, status, reason, message, lastTransitionTime: new Date(0),
  };
}

const created = condition('Created', 'True', 'Created');
const appOwner = {
  apiVersion: 'app.rancherdesktop.io/v1alpha1', kind: 'App', name: 'app', uid: 'app', controller: true,
};

function limaVM(namespace: string, name: string, running: boolean, conditions: any[] = [], extra: any = {}): any {
  return {
    metadata: { name, namespace, uid: `${ namespace }/${ name }`, ...extra.metadata },
    spec:     { running },
    status:   { conditions, ...extra.status },
  };
}

const limaVMs = [
  limaVM('b', 'zeta', true, [created, condition('Running', 'True', 'Started')], { status: { cpus: 4, memory: '6Gi', disk: '100Gi' } }),
  limaVM('a', 'wsl', false, [created, condition('Running', 'False', 'Stopped')]),
  limaVM('b', 'broken', true, [created, condition('Running', 'False', 'StartFailed', 'boom')], { status: { cpus: 2, memory: '1536Mi' } }),
];

/** Mount the page with the given LimaVMs. */
function mountPage(vms: any[], mocks: Record<string, unknown> = {}) {
  return mount(VirtualMachines, {
    global: sortableTableGlobal({
      error: undefined, limaVMs: vms, setHeader: jest.fn(), watchResources: () => Promise.resolve(), ...mocks,
    }),
  });
}

/** Mount the page with the given LimaVMs, and return its table. */
function mountTable(vms: any[], mocks: Record<string, unknown> = {}) {
  return mountPage(vms, mocks).findComponent({ name: 'SortableTable' });
}

describe('VirtualMachines', () => {
  it('shows the Create button and watches what it reads', () => {
    const setHeader = jest.fn();
    const watchResources = jest.fn(() => Promise.resolve());

    mountTable([], { setHeader, watchResources });
    expect(setHeader).toHaveBeenCalledWith({ titleKey: 'virtualMachines.title', action: 'VirtualMachinesButtonCreate' });
    expect(watchResources).toHaveBeenCalledWith(['limaVMs', 'limaTemplates', 'hostInfos', 'namespaces']);
  });

  it('groups the VMs by namespace, sorted by name', () => {
    const table = mountTable(limaVMs);
    const rows = table.findAll('tr.group-row, tr.main-row').map(row => row.findAll('td').map(td => td.text()));

    // A main row starts with its checkbox cell and ends with its shell and action menu cells.
    expect(rows).toEqual([
      ['a'],
      ['', 'wsl', 'Stopped', '—', '—', '—', '', ''],
      ['b'],
      ['', 'broken', 'Failed', '2', '1.5 GiB', '—', '', ''],
      ['', 'zeta', 'Running', '4', '6 GiB', '100 GiB', '', ''],
    ]);
  });

  describe('shell column', () => {
    const running = [created, condition('Running', 'True', 'Started')];
    const vms = [
      limaVM('a', 'idle', true, running),
      limaVM('a', 'attached', true, running, { status: { shellSessionOpen: true } }),
      limaVM('a', 'stopped', false, [created, condition('Running', 'False', 'Stopped')]),
    ];

    /** Mount the page and return each VM's shell button by name. */
    function shellButtons(push = jest.fn()) {
      const rows = mountTable(vms, { $router: { push } }).findAll('tr.main-row');

      return Object.fromEntries(rows.map(row => [row.findAll('td')[1].text(), row.get('[data-testid="shell-session-button"]')]));
    }

    it('shows the dot only on a VM with an open shell session', () => {
      const buttons = shellButtons();

      expect(buttons.attached.find('[data-testid="shell-session-dot"]').exists()).toBe(true);
      expect(buttons.idle.find('[data-testid="shell-session-dot"]').exists()).toBe(false);
    });

    it('disables the button on a VM that is not running', () => {
      const buttons = shellButtons();

      expect(buttons.stopped.attributes()).toHaveProperty('disabled');
      expect(buttons.idle.attributes()).not.toHaveProperty('disabled');
    });

    it('opens the VM\'s details page on its Shell tab', async() => {
      const push = jest.fn();

      await shellButtons(push).attached.trigger('click');
      expect(push).toHaveBeenCalledWith({
        name: 'virtual-machine-info', params: { namespace: 'a', name: 'attached' }, query: {}, hash: '#tab-shell',
      });
      expect(takeShellRequest('a/attached')).toBe(true);
    });

    it('opens the switcher on the selected VMs and the opened one', async() => {
      const push = jest.fn();
      const table = mountTable(vms, { $router: { push } });
      const rows = table.props('rows') as any[];

      table.vm.selectedRows = rows.filter(row => row.metadata.name === 'stopped');
      await flushPromises();
      await table.findAll('tr.main-row').find(row => row.text().includes('idle'))!.get('[data-testid="shell-session-button"]').trigger('click');
      expect(push).toHaveBeenCalledWith({
        name:   'virtual-machine-info',
        params: { namespace: 'a', name: 'idle' },
        query:  { selected: ['a/stopped', 'a/idle'], switcher: 'open' },
        hash:   '#tab-shell',
      });
    });
  });

  it('offers the namespace grouping to Group By', () => {
    const fields = mountPage(limaVMs).getComponent(TableViewControls).props('groupFields') as { id: string }[];

    expect(fields[0].id).toBe('group:namespace');
  });

  it('follows a locale switch in its headers and grouping', async() => {
    const { t: tt, switchLocale } = switchableT();
    const wrapper = mountPage(limaVMs, { t: tt });

    await switchLocale();
    expect(wrapper.getComponent({ name: 'SortableTable' }).props('headers'))
      .toContainEqual(expect.objectContaining({ label: tt('virtualMachines.table.header.status') }));
    expect(wrapper.getComponent(TableViewControls).props('groupFields'))
      .toContainEqual(expect.objectContaining({ label: tt('virtualMachines.table.group.namespace') }));
  });

  it.each([
    ['status as the badge shows it, under the status field', 'status:läuft'],
    ['status as the badge shows it, without a field name', 'läuft'],
    ['memory as its cell shows it', 'memory:"6 GiB"'],
  ])('finds a VM by its %s', (_, query) => {
    // The English label and the state are both "Running", so use another
    // word to see which one the query reads.
    const tt = (key: string) => (key === 'virtualMachines.status.running' ? 'Läuft' : t(key));
    const rows = (VirtualMachines as any).computed.rows.call({ limaVMs, t, getVirtualMachineActions: () => [] });
    const fields = fieldsFor((VirtualMachines as any).computed.headers.call({ t: tt }), rows);
    const found = applyQueryExpression(rows, parseQueryExpression(query, fields), fields);

    expect(found.map((row: any) => row.metadata.name)).toEqual(['zeta']);
  });

  describe('actions', () => {
    const { methods } = VirtualMachines as any;
    const stopping = [created, condition('Running', 'True', 'Started')];

    it.each([
      ['a stopped VM', limaVM('ns', 'vm', false, [created, condition('Running', 'False', 'Stopped')]), [true, true, false, true, false]],
      ['a pending VM', limaVM('ns', 'vm', false), [true, true, false, true, false]],
      ['a VM that failed to start', limaVM('ns', 'vm', false, [created, condition('Running', 'False', 'StartFailed')]), [true, true, false, true, false]],
      ['a stopping VM', limaVM('ns', 'vm', false, stopping), [true, true, false, false, false]],
      ['a running VM', limaVM('ns', 'vm', true, stopping), [true, false, true, false, true]],
      ['a starting VM', limaVM('ns', 'vm', true, [created]), [true, false, true, false, false]],
      ['a failed VM that should run', limaVM('ns', 'vm', true, [created, condition('Running', 'False', 'StartFailed')]), [true, false, true, false, false]],
      ['the App\'s stopped VM', limaVM('rancher-desktop', 'rd', false, [], { metadata: { ownerReferences: [appOwner] } }), [true, false, false, false, false]],
      ['the App\'s running VM', limaVM('rancher-desktop', 'rd', true, stopping, { metadata: { ownerReferences: [appOwner] } }), [true, false, false, false, true]],
      ['a VM that the App owns without controlling it', limaVM('ns', 'vm', false, [], { metadata: { ownerReferences: [{ ...appOwner, controller: false }] } }), [true, true, false, true, false]],
    ])('sets which of Info, Start, Stop, Delete and Shell are enabled for %s', (_, vm, expected) => {
      const actions = methods.getVirtualMachineActions.call({ t }, vm, limaVMStatus(vm));

      expect(actions.map((action: any) => action.action)).toEqual(['openInfo', 'startVirtualMachine', 'stopVirtualMachine', 'deleteVirtualMachine', 'openShell']);
      expect(actions.map((action: any) => action.enabled)).toEqual(expected);
      expect(actions.map((action: any) => action.bulkable)).toEqual([true, true, true, true, false]);
    });

    it('opens the details page from Info, on the page\'s first tab', () => {
      const push = jest.fn();
      const row = mountTable([limaVM('ns', 'vm', false)], { $router: { push } }).props('rows')[0];

      row.openInfo();
      expect(push).toHaveBeenCalledWith({
        name: 'virtual-machine-info', params: { namespace: 'ns', name: 'vm' }, query: {}, hash: undefined,
      });
    });

    it.each([
      ['startVirtualMachine', limaVM('ns', 'vm', false), true],
      ['stopVirtualMachine', limaVM('ns', 'vm', true), false],
    ])('%s sets the VM\'s desired state', async(action, vm, running) => {
      const limaVMSetRunning = jest.fn(() => Promise.resolve());

      await mountTable([vm], { limaVMSetRunning }).props('rows')[0][action]();
      expect(limaVMSetRunning).toHaveBeenCalledWith({ namespace: 'ns', name: 'vm', running });
    });

    it('applies a bulk Stop only to the selected VMs it can stop', () => {
      const limaVMSetRunning = jest.fn(() => Promise.resolve());
      const vms = [
        limaVM('a', 'up', true),
        limaVM('a', 'down', false),
        limaVM('rancher-desktop', 'rd', true, [], { metadata: { ownerReferences: [appOwner] } }),
      ];
      const table = mountTable(vms, { limaVMSetRunning });

      table.vm.update(table.props('rows'), []);
      table.vm.applyTableAction({ action: 'stopVirtualMachine' });
      expect(limaVMSetRunning.mock.calls).toEqual([[{ namespace: 'a', name: 'up', running: false }]]);
    });
  });

  describe('opening a VM', () => {
    // Grouped by namespace, the table draws a/db, a/web, b/db, b/web.
    const vms = [limaVM('b', 'web', false), limaVM('a', 'web', false), limaVM('b', 'db', false), limaVM('a', 'db', false)];

    /** Mount the page and select the given VMs, by `namespace/name`, in the order given. */
    async function mountWithSelection(selected: string[]) {
      const push = jest.fn();
      const wrapper = mountPage(vms, { $router: { push } });
      const table = wrapper.findComponent({ name: 'SortableTable' });
      const rows = table.props('rows') as any[];

      table.vm.selectedRows = selected.map(uid => rows.find(row => row.metadata.uid === uid));
      await flushPromises();

      return { wrapper, push };
    }

    /** Mount the page, select the given VMs, and click the name of the VM `opened`. */
    async function openWithSelection(selected: string[], opened: string) {
      const { wrapper, push } = await mountWithSelection(selected);
      await wrapper.get(`tr.main-row[data-node-id="${ opened }"] .details-link`).trigger('click');

      return push;
    }

    it.each([
      ['the selected VM', ['b/db'], 'b/db'],
      ['the selected VM nearest the top of the table', ['b/db', 'a/web'], 'a/web'],
      ['the selected VM, not an unselected one with the same name in another namespace', ['b/web', 'b/db'], 'b/db'],
    ])('opens %s from the Info button', async(_, selected, opened) => {
      const { wrapper, push } = await mountWithSelection(selected);
      const [namespace, name] = opened.split('/');

      await wrapper.get('[data-testid="sortable-table-openInfo"]').trigger('click');
      expect(push.mock.calls).toEqual([[{
        name: 'virtual-machine-info', params: { namespace, name }, query: { selected, switcher: 'open' }, hash: undefined,
      }]]);
    });

    it('opens the topmost selected VM from Info in the right-click menu', async() => {
      const { wrapper, push } = await mountWithSelection(['b/web', 'a/web']);
      const commit = wrapper.findComponent({ name: 'SortableTable' }).vm.$store.commit as ReturnType<typeof jest.fn>;

      await wrapper.findAll('tr.main-row')[3].trigger('contextmenu');
      await flushPromises();
      const [, menu] = commit.mock.calls.find(([type]) => type === 'action-menu/show') as [string, any];
      const info = menu.resources[0].availableActions.find((action: { action: string }) => action.action === 'openInfo');
      const store = createStore({ modules: { 'action-menu': { namespaced: true, ...actionMenu } } });

      store.commit('action-menu/show', menu);
      await store.dispatch('action-menu/execute', { action: info, opts: {} });
      expect(push.mock.calls).toEqual([[expect.objectContaining({ params: { namespace: 'a', name: 'web' } })]]);
    });

    it('opens the switcher on the selected VMs and the one whose name is clicked', async() => {
      expect(await openWithSelection(['b/web', 'a/web'], 'a/db')).toHaveBeenCalledWith({
        name:   'virtual-machine-info',
        params: { namespace: 'a', name: 'db' },
        query:  { selected: ['b/web', 'a/web', 'a/db'], switcher: 'open' },
        hash:   undefined,
      });
    });

    it('leaves the query empty without a selection', async() => {
      expect(await openWithSelection([], 'b/db')).toHaveBeenCalledWith({
        name: 'virtual-machine-info', params: { namespace: 'b', name: 'db' }, query: {}, hash: undefined,
      });
    });

    it('lets Tab reach a VM\'s name link and opens the VM on Enter', async() => {
      const { wrapper, push } = await mountWithSelection([]);
      const link = wrapper.get('tr.main-row[data-node-id="b/db"] .details-link');

      expect(link.attributes('tabindex')).toBe('0');
      await link.trigger('keydown', { key: 'Enter' });
      expect(push).toHaveBeenCalledWith({
        name: 'virtual-machine-info', params: { namespace: 'b', name: 'db' }, query: {}, hash: undefined,
      });
    });
  });

  describe('name clicks', () => {
    const { methods } = VirtualMachines as any;

    function clickEvent(modifiers: Record<string, boolean> = {}): any {
      return {
        shiftKey: false, ctrlKey: false, metaKey: false, preventDefault: jest.fn(), stopPropagation: jest.fn(), ...modifiers,
      };
    }

    it('opens the details page for a plain click', () => {
      const row = { openInfo: jest.fn() };

      methods.onVirtualMachineNameClick(clickEvent(), row);
      expect(row.openInfo).toHaveBeenCalled();
    });

    it.each([
      ['a shift-click', { shiftKey: true }],
      // Cmd on macOS and Ctrl elsewhere add to the selection; set both so the test holds on every platform.
      ['a click that adds to the selection', { ctrlKey: true, metaKey: true }],
    ])('leaves %s to the table', (_, modifiers) => {
      const row = { openInfo: jest.fn() };
      const event = clickEvent(modifiers);

      methods.onVirtualMachineNameClick(event, row);
      expect(row.openInfo).not.toHaveBeenCalled();
      expect(event.stopPropagation).not.toHaveBeenCalled();
    });
  });

  describe('deletion', () => {
    /** Build the row that SortableTable would render for a single LimaVM. */
    function rowFor(vm: any, context: any) {
      const self = {
        limaVMs:                  [vm],
        t,
        getVirtualMachineActions: () => [],
        ...context,
      };

      return (VirtualMachines as any).computed.rows.call(self)[0];
    }

    it('does not delete the VM when the user cancels', async() => {
      const limaVMDelete = jest.fn();
      const confirmDelete = jest.fn(() => Promise.resolve(false));

      await rowFor(limaVM('ns', 'vm', false), { limaVMDelete, confirmDelete }).deleteVirtualMachine();
      expect(confirmDelete).toHaveBeenCalledWith(['ns/vm']);
      expect(limaVMDelete).not.toHaveBeenCalled();
    });

    it('deletes the whole bulk selection once the user confirms', async() => {
      const limaVMDelete = jest.fn();
      const confirmDelete = jest.fn(() => Promise.resolve(true));
      const selection = [rowFor(limaVM('a', 'one', false), {}), rowFor(limaVM('b', 'two', false), {})];

      await rowFor(limaVM('a', 'one', false), { limaVMDelete, confirmDelete }).deleteVirtualMachine(selection);
      expect(confirmDelete).toHaveBeenCalledWith(['a/one', 'b/two']);
      expect(limaVMDelete.mock.calls).toEqual([[{ namespace: 'a', name: 'one' }], [{ namespace: 'b', name: 'two' }]]);
    });
  });
});
