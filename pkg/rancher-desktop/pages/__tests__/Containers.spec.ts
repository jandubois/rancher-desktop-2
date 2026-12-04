import { jest } from '@jest/globals';
import { flushPromises, mount } from '@vue/test-utils';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { createStore } from 'vuex';

import * as actionMenu from '@pkg/store/action-menu';
import { takeShellRequest } from '@pkg/utils/shellRequest';
import { fieldsFor } from '@pkg/utils/table-views/fields';
import { applyQueryExpression } from '@pkg/utils/table-views/filter-rows';
import { parseQueryExpression } from '@pkg/utils/table-views/query';
import { writeView } from '@pkg/utils/table-views/storage';
import mockModules from '@pkg/utils/testUtils/mockModules';
import { sortableTableGlobal } from '@pkg/utils/testUtils/sortableTable';
import { switchableT, t } from '@pkg/utils/testUtils/translations';
import {
  IoRancherdesktopContainersV1alpha1Container as Container,
  IoRancherdesktopContainersV1alpha1ContainerStatusStatusEnum as ContainerStatus,
} from '@rdd-client';

const componentStub = { template: '<div />' };
const showMessageBox = jest.fn<(channel: string, options: any) => Promise<{ response: number }>>();

/** What the mapped state and getters read */
const engine: Record<string, unknown> = {};

dayjs.extend(relativeTime);

mockModules({
  '@pkg/entry/store':  {
    mapTypedActions(module: string, arg: string[] | Record<string, string>) {
      const actions: Record<string, Record<string, jest.Mock>> = {
        'container-engine': {
          watchResources:   jest.fn(() => Promise.resolve()),
          unwatchResources: jest.fn(() => Promise.resolve()),
        },
      };
      const props = Array.isArray(arg) ? arg : Object.values(arg);
      return Object.fromEntries(props.map((prop) => [
        prop,
        actions[module]?.[prop] ?? jest.fn(),
      ]));
    },
    mapTypedGetters(module: string, arg: string[] | Record<string, string>) {
      const props = Array.isArray(arg) ? arg : Object.values(arg);
      return Object.fromEntries(props.map((prop) => [prop, () => engine[prop]]));
    },
    mapTypedMutations(module: string, arg: string[] | Record<string, string>) {
      const props = Array.isArray(arg) ? arg : Object.values(arg);
      return Object.fromEntries(props.map((prop) => [prop, jest.fn()]));
    },
    mapTypedState(module: string, arg: string[] | Record<string, string>) {
      const props = Array.isArray(arg) ? arg : Object.values(arg);
      return Object.fromEntries(props.map((prop) => [prop, () => engine[prop]]));
    },
  },
  '@pkg/utils/ipcRenderer': {
    ipcRenderer: {
      on:             jest.fn(),
      send:           jest.fn(),
      invoke:         showMessageBox,
      removeListener: jest.fn(),
    },
  },
  '@pkg/components/BadgeState.vue':          componentStub,
  '@pkg/components/Banner.vue':              componentStub,
  '@pkg/components/form/Checkbox.vue':       componentStub,
  '@pkg/components/form/LabeledTooltip.vue': componentStub,
  electron:                                  { shell: { openExternal: jest.fn() } },
});

const { default: Containers } = await import('@pkg/pages/Containers.vue');
const { default: TableViewControls } = await import('@pkg/components/TableViews/TableViewControls.vue');
const { default: SortableTable } = await import('@pkg/components/SortableTable/index.vue');

describe('Containers methods', () => {
  const { methods } = Containers as any;

  function container(name: string, labels: Record<string, string> = {}): Container {
    return {
      metadata: { name: `${ name }-id`, namespace: 'default' },
      status:   {
        id:        `${ name }-id`,
        image:     'scratch',
        namespace: 'default',
        name,
        path:      '/bin/false',
        status:    ContainerStatus.Exited,
        labels,
      },
    };
  }

  /** Build the rows SortableTable would render for the given containers. */
  function rowsFor(items: Container[], context: any) {
    const self = {
      containers:          items,
      supportsNamespaces:  true,
      getContainerActions: () => [],
      getPortList:         () => [],
      ...context,
    };

    return (Containers as any).computed.rows.call(self);
  }

  /** Build the row SortableTable would render for a single container. */
  function rowFor(item: Container, context: any) {
    return rowsFor([item], context)[0];
  }

  it('adds restart actions for running containers', () => {
    const wrapper = mount(Containers, { global: sortableTableGlobal() });
    const running: Container = {
      status: {
        id:        'running-id',
        image:     'scratch',
        namespace: 'default',
        name:      'stopped-container',
        path:      '/bin/false',
        status:    ContainerStatus.Running,
      },
    };
    const stopped: Container = {
      status: {
        id:        'stopped-id',
        image:     'scratch',
        namespace: 'default',
        name:      'stopped-container',
        path:      '/bin/false',
        status:    ContainerStatus.Exited,
      },
    };

    expect(wrapper.vm.getContainerActions(running)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        action:   'restartContainer',
        label:    t('containers.manage.table.action.restart'),
        bulkable: true,
        enabled:  true,
      }),
    ]));
    expect(wrapper.vm.getContainerActions(stopped)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        action:   'restartContainer',
        label:    t('containers.manage.table.action.restart'),
        bulkable: true,
        enabled:  false,
      }),
    ]));
  });

  it('translates every action label', () => {
    // Wrap the English text so a translated label is told apart from a hardcoded one.
    // The test t() returns `%key%` for a missing key, so a `%` fails the check too.
    const marked = { ...methods, t: (key: string) => `[${ t(key) }]` };
    const labels: string[] = methods.getContainerActions.call(marked, container('web')).map((action: any) => action.label);

    expect(labels.filter(label => !/^\[[^%]+\]$/.test(label))).toEqual([]);
  });

  describe('grouping', () => {
    it.each([
      ['no grouping labels', {}, 'Standalone Containers'],
      ['a compose project label', { 'com.docker.compose.project': 'shop' }, 'shop'],
      ['kubernetes pod labels', {
        'io.kubernetes.pod.name':      'web-0',
        'io.kubernetes.pod.namespace': 'default',
      }, 'default/web-0'],
    ])('groups a container with %s', (_, labels, expectedGroup) => {
      expect(rowFor(container('web', labels), {}).projectGroup).toBe(expectedGroup);
    });
  });

  describe('group labels', () => {
    // Wrap the English text so a translated label is told apart from a raw group key.
    // Like the app's global t(), this one reads `this`.
    const marked = {
      wrap: (text: string) => `[${ text }]`,
      t(key: string) {
        return this.wrap(t(key));
      },
    };

    it('translates the standalone group', () => {
      expect(methods.groupLabel.call(marked, 'Standalone Containers')).toBe('[Standalone Containers]');
    });

    it.each(['shop', 'default/web-0'])('shows the %s group name as is', (group) => {
      expect(methods.groupLabel.call(marked, group)).toBe(group);
    });
  });

  describe('search', () => {
    it.each([
      ['name', 'web'],
      ['state', 'running'],
      ['port, as the column shows it', '8080:80'],
      ['state field', 'state:running'],
      ['name field', 'name:web'],
      ['image field', 'image:nginx'],
      ['label field', 'label:tier:front'],
    ])('finds a container by its %s', (_, query) => {
      const web = container('web', { tier: 'front' });

      web.status!.image = 'nginx';
      web.status!.status = ContainerStatus.Running;
      web.status!.ports = [{ name: '80/tcp', bindings: [{ hostIP: '0.0.0.0', hostPort: '8080' }] }];
      const headers = (Containers as any).computed.headers.call({ t });
      const rows = rowsFor([web, container('db')], { getPortList: methods.getPortList });
      const fields = fieldsFor(headers, rows);
      const found = applyQueryExpression(rows, parseQueryExpression(query, fields), fields);

      expect(found.map((row: any) => row.status.name)).toEqual(['web']);
    });
  });

  describe('page', () => {
    afterEach(() => {
      delete engine.containers;
      delete engine.supportsNamespaces;
    });

    async function mountPage(items: Container[], mocks: Record<string, unknown> = {}) {
      engine.containers = items;
      engine.supportsNamespaces = true;
      const wrapper = mount(Containers, { global: sortableTableGlobal(mocks) });

      await flushPromises();

      return wrapper;
    }

    it('shows the state, name, image and started cells', async() => {
      const web = container('web');
      const startedAt = dayjs().subtract(3, 'hour').toDate();

      web.status!.image = 'nginx';
      web.status!.startedAt = startedAt;
      const wrapper = await mountPage([web]);

      expect(wrapper.find('[data-testid="container-state"]').attributes('label')).toBe(ContainerStatus.Exited);
      expect(wrapper.find('.details-link').text()).toBe('web');
      expect(wrapper.findAll('tr.main-row td').map(cell => cell.text())).toEqual(expect.arrayContaining([
        'nginx',
        dayjs(startedAt).toNow(true),
      ]));
    });

    it('groups rows under the page\'s own heading', async() => {
      const wrapper = await mountPage([
        container('web', { 'com.docker.compose.project': 'shop' }),
        container('db'),
      ]);

      expect(wrapper.findAll('tr.group-row').map(row => row.text()).sort()).toEqual([
        t('containers.manage.table.group.standalone'),
        'shop',
      ]);
    });

    it('offers each column to Group By', async() => {
      const wrapper = await mountPage([container('web')]);
      const fields = wrapper.findComponent(TableViewControls).props('groupFields') as { id: string }[];

      expect(fields.map(field => field.id)).toEqual(['group:projectGroup', 'state', 'name', 'image', 'ports', 'started']);
    });

    describe('shell column', () => {
      /** Mount the page and return each container's shell button by name. */
      async function shellButtons(push = jest.fn()) {
        const idle = container('idle');
        const attached = container('attached');
        const stopped = container('stopped');

        idle.status!.status = ContainerStatus.Running;
        attached.status!.status = ContainerStatus.Running;
        attached.status!.shellSessionOpen = true;
        const wrapper = await mountPage([idle, attached, stopped], { $router: { push } });

        return Object.fromEntries(wrapper.findAll('tr.main-row').map(row => [
          row.get('.details-link').text(),
          row.get('[data-testid="shell-session-button"]'),
        ]));
      }

      it('shows the dot only on a container with an open shell session', async() => {
        const buttons = await shellButtons();

        expect(buttons.attached.find('[data-testid="shell-session-dot"]').exists()).toBe(true);
        expect(buttons.idle.find('[data-testid="shell-session-dot"]').exists()).toBe(false);
      });

      it('disables the button on a container that is not running', async() => {
        const buttons = await shellButtons();

        expect(buttons.stopped.attributes()).toHaveProperty('disabled');
        expect(buttons.idle.attributes()).not.toHaveProperty('disabled');
      });

      it('opens the Shell tab of the container\'s info page', async() => {
        const push = jest.fn();

        await (await shellButtons(push)).attached.trigger('click');
        expect(push).toHaveBeenCalledWith({ path: '/containers/info/attached-id', query: {}, hash: '#tab-shell' });
        expect(takeShellRequest('attached-id')).toBe(true);
      });
    });

    describe('opening a container', () => {
      afterEach(() => {
        localStorage.clear();
      });

      /** Mount the page and select the named rows as if the user clicked them in the order given. */
      async function mountWithSelection(selected: string[], items = ['web', 'db', 'cache'].map(name => container(name))) {
        const push = jest.fn();
        const wrapper = await mountPage(items, { $router: { push } });
        const table = wrapper.findComponent(SortableTable);
        const rows = table.props('rows') as Container[];
        const picked = selected.map(name => rows.find(row => row.status!.name === name));

        expect(picked).not.toContain(undefined);
        table.vm.selectedRows = picked;
        await flushPromises();

        return { wrapper, push };
      }

      /** Mount the page, select the named rows, and click the name of `opened`. */
      async function openWithSelection(selected: string[], opened: string) {
        const { wrapper, push } = await mountWithSelection(selected);

        await wrapper.findAll('.details-link').find(link => link.text() === opened)!.trigger('click');

        return push;
      }

      it.each([
        ['the selected container', ['cache'], 'cache'],
        ['the selected container nearest the top of the table', ['web', 'db'], 'db'],
      ])('opens %s from the Info button', async(_, selected, opened) => {
        const { wrapper, push } = await mountWithSelection(selected);

        await wrapper.get('[data-testid="sortable-table-viewInfo"]').trigger('click');
        expect(push.mock.calls).toEqual([[{
          path:  `/containers/info/${ opened }-id`,
          query: { selected: selected.map(name => `${ name }-id`), switcher: 'open' },
          hash:  undefined,
        }]]);
      });

      it('opens the selected container drawn nearest the top when grouping by a label', async() => {
        // Ungrouped, the table draws cache, db, web; grouped by tier, it draws cache, web, db.
        writeView('containers', { groupBy: 'label:tier' });
        const { wrapper, push } = await mountWithSelection(['db', 'web'], [
          container('web', { tier: 'back' }),
          container('db', { tier: 'front' }),
          container('cache', { tier: 'back' }),
        ]);

        await wrapper.get('[data-testid="sortable-table-viewInfo"]').trigger('click');
        expect(push).toHaveBeenCalledWith(expect.objectContaining({ path: '/containers/info/web-id' }));
      });

      it('opens the topmost selected container from Info in the right-click menu', async() => {
        const { wrapper, push } = await mountWithSelection(['web', 'db']);
        const commit = wrapper.findComponent(SortableTable).vm.$store.commit as ReturnType<typeof jest.fn>;

        await wrapper.findAll('tr.main-row').find(row => row.text().includes('web'))!.trigger('contextmenu');
        await flushPromises();
        const [, menu] = commit.mock.calls.find(([type]) => type === 'action-menu/show') as [string, any];
        const info = menu.resources[0].availableActions.find((action: { action: string }) => action.action === 'viewInfo');
        const store = createStore({ modules: { 'action-menu': { namespaced: true, ...actionMenu } } });

        store.commit('action-menu/show', menu);
        await store.dispatch('action-menu/execute', { action: info, opts: {} });
        expect(push.mock.calls).toEqual([[expect.objectContaining({ path: '/containers/info/db-id' })]]);
      });

      it('opens the switcher on the selected containers and the opened one', async() => {
        expect(await openWithSelection(['db', 'web'], 'cache')).toHaveBeenCalledWith({
          path:  '/containers/info/cache-id',
          query: { selected: ['db-id', 'web-id', 'cache-id'], switcher: 'open' },
          hash:  undefined,
        });
      });

      it('leaves the query empty without a selection', async() => {
        expect(await openWithSelection([], 'cache'))
          .toHaveBeenCalledWith({ path: '/containers/info/cache-id', query: {}, hash: undefined });
      });

      it('lets Tab reach a container\'s name link and opens the container on Enter', async() => {
        const { wrapper, push } = await mountWithSelection([]);
        const link = wrapper.findAll('.details-link').find(link => link.text() === 'cache')!;

        expect(link.attributes('tabindex')).toBe('0');
        await link.trigger('keydown', { key: 'Enter' });
        expect(push).toHaveBeenCalledWith({ path: '/containers/info/cache-id', query: {}, hash: undefined });
      });
    });

    it('places the port dropdown from the table element', async() => {
      const web = container('web');

      web.status!.ports = ['8080', '8081', '8082'].map(hostPort => {
        return { name: `${ hostPort }/tcp`, bindings: [{ hostIP: '0.0.0.0', hostPort }] };
      });
      const wrapper = await mountPage([web]);
      const content = wrapper.find('.dropdown-content').element as HTMLElement;

      expect(content.style.top).toBe('');
      await wrapper.find('.dropdown').trigger('mouseenter');
      expect(content.style.top).toBe('0px');
    });
  });

  describe('deletion', () => {
    beforeEach(() => {
      showMessageBox.mockReset();
    });

    it('names and counts the containers in the confirmation', async() => {
      showMessageBox.mockResolvedValue({ response: 0 });

      await expect(methods.confirmDelete.call({ t }, [container('one'), container('two')])).resolves.toBe(true);
      expect(showMessageBox).toHaveBeenCalledWith('show-message-box', expect.objectContaining({
        message: 'Delete 2 containers?',
        detail:  'one\ntwo',
      }));
    });

    it('reports a cancelled confirmation, and defaults to Cancel', async() => {
      const cancelButton = 1;

      showMessageBox.mockResolvedValue({ response: cancelButton });
      await expect(methods.confirmDelete.call({ t }, [])).resolves.toBe(false);
      expect(showMessageBox).toHaveBeenCalledWith('show-message-box', expect.objectContaining({
        buttons:             ['&Delete', 'Cancel'],
        cancelId:            cancelButton,
        defaultId:           cancelButton,
        normalizeAccessKeys: true,
      }));
    });

    it.each([
      ['an empty bulk selection', []],
      ['no selection, as the row menu passes', undefined],
    ])('deletes the row\'s container given %s', async(_, selection) => {
      const containerDelete = jest.fn();
      const doomed = container('doomed');
      const row = rowFor(doomed, { containerDelete, confirmDelete: () => Promise.resolve(true) });

      await row.deleteContainer(selection);
      expect(containerDelete).toHaveBeenCalledWith({ container: doomed });
    });

    it('confirms the whole bulk selection, and deletes none of it when cancelled', async() => {
      const containerDelete = jest.fn();
      const confirmDelete = jest.fn<(targets: Container[]) => Promise<boolean>>().mockResolvedValue(false);
      const doomed = [container('one'), container('two')];
      const row = rowFor(doomed[0], { containerDelete, confirmDelete });

      await row.deleteContainer(doomed);
      expect(confirmDelete).toHaveBeenCalledWith(doomed);
      expect(containerDelete).not.toHaveBeenCalled();
    });

    it('deletes the whole bulk selection once the user confirms', async() => {
      const containerDelete = jest.fn();
      const doomed = [container('one'), container('two')];
      const row = rowFor(doomed[0], { containerDelete, confirmDelete: () => Promise.resolve(true) });

      await row.deleteContainer(doomed);
      expect(containerDelete.mock.calls).toEqual(doomed.map(target => [{ container: target }]));
    });

    it('deletes what the dialog listed when the selection changes behind it', async() => {
      const containerDelete = jest.fn();
      const selection = [container('one'), container('two')];
      const doomed = [...selection];
      const row = rowFor(selection[0], {
        containerDelete,
        confirmDelete: () => {
          selection.splice(0, selection.length, container('other'));

          return Promise.resolve(true);
        },
      });

      await row.deleteContainer(selection);
      expect(containerDelete.mock.calls).toEqual(doomed.map(target => [{ container: target }]));
    });

    it('leaves the container alone when the user cancels', async() => {
      const containerDelete = jest.fn();
      const row = rowFor(container('spared'), { containerDelete, confirmDelete: () => Promise.resolve(false) });

      await row.deleteContainer();
      expect(containerDelete).not.toHaveBeenCalled();
    });
  });
});

describe('Containers cell clicks', () => {
  const { methods } = Containers as any;

  function clickEvent(modifiers: Record<string, boolean> = {}): any {
    return {
      shiftKey:        false,
      ctrlKey:         false,
      metaKey:         false,
      preventDefault:  jest.fn(),
      stopPropagation: jest.fn(),
      ...modifiers,
    };
  }

  function clickThatAddsToSelection(): any {
    return clickEvent({ ctrlKey: true, metaKey: true });
  }

  const clickedContainer = { id: 'some-container' };
  const publishedHostPort = 8080;

  function cellClickHelpers() {
    return {
      viewInfo: jest.fn(),
      openUrl:  jest.fn(),
    };
  }

  it('opens the info page when the container name is clicked', () => {
    const helpers = cellClickHelpers();

    methods.onContainerNameClick.call(helpers, clickEvent(), clickedContainer);

    expect(helpers.viewInfo).toHaveBeenCalledWith(clickedContainer);
  });

  it('leaves a shift-click on the container name to the table', () => {
    const helpers = cellClickHelpers();
    const event = clickEvent({ shiftKey: true });

    methods.onContainerNameClick.call(helpers, event, clickedContainer);

    expect(helpers.viewInfo).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
  });

  it('leaves a click that adds to the selection to the table', () => {
    const helpers = cellClickHelpers();
    const event = clickThatAddsToSelection();

    methods.onContainerNameClick.call(helpers, event, clickedContainer);

    expect(helpers.viewInfo).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
  });

  it('opens the published port when a port is clicked', () => {
    const helpers = cellClickHelpers();

    methods.onPortClick.call(helpers, clickEvent(), publishedHostPort);

    expect(helpers.openUrl).toHaveBeenCalledWith(publishedHostPort);
  });

  it('does not open the published port when the click selects rows', () => {
    const helpers = cellClickHelpers();

    methods.onPortClick.call(helpers, clickEvent({ shiftKey: true }), publishedHostPort);
    methods.onPortClick.call(helpers, clickThatAddsToSelection(), publishedHostPort);

    expect(helpers.openUrl).not.toHaveBeenCalled();
  });
});

describe('Containers headers', () => {
  it('follow a locale switch', async() => {
    const { t: tt, switchLocale } = switchableT();
    const wrapper = mount(Containers, { global: sortableTableGlobal({ t: tt }) });

    await switchLocale();
    expect(wrapper.getComponent(SortableTable).props('headers'))
      .toContainEqual(expect.objectContaining({ label: tt('containers.manage.table.header.containerName') }));
    expect(wrapper.getComponent(TableViewControls).props('groupFields'))
      .toContainEqual(expect.objectContaining({ label: tt('containers.manage.table.group.project') }));
  });
});
