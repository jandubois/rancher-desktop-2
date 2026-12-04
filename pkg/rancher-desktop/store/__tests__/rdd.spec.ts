import { jest } from '@jest/globals';
import { markRaw } from 'vue';
import { createStore } from 'vuex';

import mockModules from '@pkg/utils/testUtils/mockModules';

const send = jest.fn();

mockModules({
  '@pkg/entry/store':       undefined,
  electron:                 undefined,
  '@pkg/utils/ipcRenderer': { send },
});

const rdd = await import('../rdd');
const RDDClient = await import('@rdd-client');

const app = {
  apiVersion: 'app.rancherdesktop.io/v1alpha1',
  kind:       'App',
  metadata:   { name: 'app', resourceVersion: '1' },
  status:     { conditions: [{ type: 'KubernetesReady', status: 'True', reason: 'Ready' }] },
};

function appList(items: any[]) {
  return { metadata: { resourceVersion: '1' }, items };
}

/**
 * Build a store with the real rdd module and a fake rdd client.  The test
 * resolves each `listApp` call through `lists`, and sends watch events
 * through `watches`. `methods` adds methods to the fake client.
 */
function makeStore(methods: Record<string, unknown> = {}) {
  const lists: PromiseWithResolvers<any>[] = [];
  const watches: { callback: (phase: string, obj: any) => void, done: (err: any) => void }[] = [];
  const listApp = () => {
    const list = Promise.withResolvers<any>();

    lists.push(list);

    return list.promise;
  };
  const client = {
    listApp,
    listNamespace:              () => new Promise(() => {}),
    listNamespacedConfigMap:    () => new Promise(() => {}),
    listHostInfo:               () => new Promise(() => {}),
    listLimaVMForAllNamespaces: () => new Promise(() => {}),
    listRancherManager:         () => new Promise(() => {}),
    patchRancherManager:        jest.fn<(...args: any[]) => Promise<void>>(() => Promise.resolve()),
    ...methods,
  };
  const config = markRaw({ makeApiClient: () => client });
  const watch = markRaw({
    watch: (path: string, queryParams: any, callback: any, done: any) => {
      const request = new AbortController();

      watches.push({ callback, done });
      // The real watch calls `done` with the abort's reason when the aborted
      // request fails, after `abort()` has returned.
      request.signal.addEventListener('abort', () => setTimeout(() => done(request.signal.reason)));

      return Promise.resolve(request);
    },
  });
  const store = createStore<any>({
    modules: {
      'rdd-connection': {
        namespaced: true,
        state:      () => ({ config, watch }),
        actions:    { fetchConfig: () => Promise.resolve(config) },
        mutations:  { SET_ERROR: () => {} },
      },
      rdd: {
        namespaced: true,
        state:      rdd.state,
        getters:    rdd.getters,
        mutations:  rdd.mutations,
        actions:    rdd.actions as any,
      },
    },
    plugins: rdd.plugins,
  });

  return { store, lists, watches, client };
}

describe('rdd store', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    send.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  async function watchApps() {
    const network = makeStore();

    await network.store.dispatch('rdd/watchResources', ['apps']);
    await jest.advanceTimersByTimeAsync(0);
    expect(network.lists).toHaveLength(1);

    return network;
  }

  it('does not send a status report before the App list returns', async() => {
    const { lists } = await watchApps();

    await jest.advanceTimersByTimeAsync(5_000);
    expect(send).not.toHaveBeenCalled();

    lists[0].resolve(appList([app]));
    await jest.advanceTimersByTimeAsync(0);
    expect(send.mock.calls).toEqual([
      ['backend/app-status-changed', { KubernetesReady: [true, 'Ready'] }],
    ]);
  });

  it('sends an empty status report when the first list does not have an App', async() => {
    const { lists } = await watchApps();

    lists[0].resolve(appList([]));
    await jest.advanceTimersByTimeAsync(0);
    expect(send.mock.calls).toEqual([['backend/app-status-changed', {}]]);
  });

  it('keeps the App while a restarted watch waits for a slow list', async() => {
    const { store, lists } = await watchApps();

    lists[0].resolve(appList([app]));
    await jest.advanceTimersByTimeAsync(0);
    send.mockClear();

    await store.dispatch('rdd/rewatchResources', ['apps']);
    await jest.advanceTimersByTimeAsync(5_000);
    expect(lists).toHaveLength(2);
    expect(store.state.rdd.apps).toEqual([app]);
    expect(send).not.toHaveBeenCalled();

    lists[1].resolve(appList([JSON.parse(JSON.stringify(app))]));
    await jest.advanceTimersByTimeAsync(0);
    expect(store.state.rdd.apps).toEqual([app]);
    expect(send.mock.calls).toEqual([
      ['backend/app-status-changed', { KubernetesReady: [true, 'Ready'] }],
    ]);
  });

  it('sends an empty status report when the list after a watch restart does not have an App', async() => {
    const { store, lists } = await watchApps();

    lists[0].resolve(appList([app]));
    await jest.advanceTimersByTimeAsync(0);
    send.mockClear();

    await store.dispatch('rdd/rewatchResources', ['apps']);
    lists[1].resolve(appList([]));
    await jest.advanceTimersByTimeAsync(0);
    expect(store.state.rdd.apps).toEqual([]);
    expect(send.mock.calls).toEqual([['backend/app-status-changed', {}]]);
  });

  it('ignores a list that returns after its watch restarted', async() => {
    const { store, lists } = await watchApps();

    await store.dispatch('rdd/rewatchResources', ['apps']);
    lists[0].resolve(appList([app]));
    await jest.advanceTimersByTimeAsync(0);
    expect(store.state.rdd.apps).toBeNull();
    expect(send).not.toHaveBeenCalled();

    lists[1].resolve(appList([app]));
    await jest.advanceTimersByTimeAsync(0);
    expect(send.mock.calls).toEqual([
      ['backend/app-status-changed', { KubernetesReady: [true, 'Ready'] }],
    ]);
  });

  it('commits an empty list and resolves waitForResources', async() => {
    const { store, lists } = await watchApps();
    let loaded = false;

    store.dispatch('rdd/waitForResources', ['apps']).then(() => {
      loaded = true;
    });
    expect(store.state.rdd.apps).toBeNull();

    lists[0].resolve(appList([]));
    await jest.advanceTimersByTimeAsync(0);
    expect(store.state.rdd.apps).toEqual([]);
    expect(loaded).toBe(true);
  });

  it('waits for a new list when a stopped watch starts again', async() => {
    const { store, lists } = await watchApps();
    const debug = jest.spyOn(console, 'debug').mockImplementation(() => {});

    lists[0].resolve(appList([app]));
    await jest.advanceTimersByTimeAsync(0);
    await store.dispatch('rdd/unwatchResources', ['apps']);
    // The stopped watch reports its end, which marks the list as loaded.
    await jest.advanceTimersByTimeAsync(0);
    expect(debug.mock.calls).toEqual([['apps: Closing connection without error']]);
    debug.mockRestore();

    await store.dispatch('rdd/watchResources', ['apps']);
    let appsWhenLoaded: unknown;

    store.dispatch('rdd/waitForResources', ['apps']).then(() => {
      appsWhenLoaded = store.state.rdd.apps;
    });
    await jest.advanceTimersByTimeAsync(5_000);
    expect(lists).toHaveLength(2);
    expect(appsWhenLoaded).toBeUndefined();

    lists[1].resolve(appList([]));
    await jest.advanceTimersByTimeAsync(0);
    expect(appsWhenLoaded).toEqual([]);
  });

  it('merges the given fields into the RancherManager spec', async() => {
    const { store, client } = makeStore();

    await store.dispatch('rdd/patchRancherManagerSpec', { installed: false });
    expect(client.patchRancherManager).toHaveBeenCalledTimes(1);
    const [params, options] = client.patchRancherManager.mock.calls[0];
    const setHeaderParam = jest.fn();

    for (const middleware of options.middleware) {
      middleware.pre({ setHeaderParam });
    }
    expect(params).toEqual({ name: 'rancher-manager', body: { spec: { installed: false } } });
    expect(setHeaderParam.mock.calls).toEqual([['Content-Type', 'application/merge-patch+json']]);
  });

  it('sends an empty status report when the App is deleted', async() => {
    const { lists, watches } = await watchApps();

    lists[0].resolve(appList([app]));
    await jest.advanceTimersByTimeAsync(0);
    expect(watches).toHaveLength(1);
    send.mockClear();

    watches[0].callback('DELETED', app);
    await jest.advanceTimersByTimeAsync(0);
    expect(send.mock.calls).toEqual([['backend/app-status-changed', {}]]);
  });

  describe('LimaVM actions', () => {
    it.each([true, false])('patches spec.running to %s', async(running) => {
      const patchNamespacedLimaVM = jest.fn(() => Promise.resolve({}));
      const { store } = makeStore({ patchNamespacedLimaVM });

      await store.dispatch('rdd/limaVMSetRunning', { namespace: 'ns', name: 'vm', running });
      expect(patchNamespacedLimaVM).toHaveBeenCalledWith({ namespace: 'ns', name: 'vm', body: { spec: { running } } }, expect.anything());
      expect(store.state.rdd.error).toBeUndefined();
    });

    it.each([
      ['reports a failed delete', 500, true],
      ['ignores a delete of a VM that is already gone', 404, false],
    ])('%s', async(_, code, reported) => {
      const error = new RDDClient.ApiException(code, 'failed', {}, {});
      const deleteNamespacedLimaVM = jest.fn(() => Promise.reject(error));
      const { store } = makeStore({ deleteNamespacedLimaVM });

      await store.dispatch('rdd/limaVMDelete', { namespace: 'ns', name: 'vm' });
      expect(deleteNamespacedLimaVM).toHaveBeenCalledWith({ namespace: 'ns', name: 'vm' });
      expect(store.state.rdd.error).toBe(reported ? error : undefined);
    });

    describe('limaVMCreate', () => {
      const args = { namespace: 'ns', name: 'vm', overlay: 'base: template:fedora\ncpus: 2 # mine\n', running: true };

      function createStore(methods: Record<string, unknown>) {
        const calls: string[] = [];
        const record = (method: string, impl: () => Promise<unknown>) => jest.fn(() => {
          calls.push(method);

          return impl();
        });
        const fakes = {
          createNamespacedConfigMap: record('createNamespacedConfigMap', () => Promise.resolve({})),
          createNamespacedLimaVM:    record('createNamespacedLimaVM', () => Promise.resolve({ metadata: { uid: 'uid-1' } })),
          patchNamespacedConfigMap:  record('patchNamespacedConfigMap', () => Promise.resolve({})),
          deleteNamespacedConfigMap: record('deleteNamespacedConfigMap', () => Promise.resolve({})),
          createNamespace:           record('createNamespace', () => Promise.resolve({})),
          deleteNamespace:           record('deleteNamespace', () => Promise.resolve({})),
        };

        for (const [method, impl] of Object.entries(methods)) {
          fakes[method as keyof typeof fakes] = record(method, impl as () => Promise<unknown>);
        }

        return { ...makeStore(fakes), calls, fakes };
      }

      it('creates the ConfigMap with the overlay, then the LimaVM, then makes the VM own the ConfigMap', async() => {
        const { store, calls, fakes } = createStore({});

        await store.dispatch('rdd/limaVMCreate', args);
        expect(calls).toEqual(['createNamespacedConfigMap', 'createNamespacedLimaVM', 'patchNamespacedConfigMap']);
        expect(fakes.createNamespacedConfigMap).toHaveBeenCalledWith({
          namespace: 'ns',
          body:      expect.objectContaining({ metadata: { name: 'vm' }, data: { template: 'base: template:fedora\ncpus: 2 # mine\n' } }),
        });
        expect(fakes.createNamespacedLimaVM).toHaveBeenCalledWith({
          namespace: 'ns',
          body:      expect.objectContaining({ metadata: { name: 'vm' }, spec: { templateRef: { name: 'vm' }, running: true } }),
        });
        expect(fakes.patchNamespacedConfigMap).toHaveBeenCalledWith({
          namespace: 'ns',
          name:      'vm',
          body:      {
            metadata: {
              ownerReferences: [{
                apiVersion: 'lima.rancherdesktop.io/v1alpha1', kind: 'LimaVM', name: 'vm', uid: 'uid-1', controller: true, blockOwnerDeletion: true,
              }],
            },
          },
        }, expect.anything());
        expect(store.state.rdd.error).toBeUndefined();
      });

      it('deletes the ConfigMap when the LimaVM cannot be created', async() => {
        const error = new RDDClient.ApiException(409, 'exists', {}, {});
        const { store, calls, fakes } = createStore({ createNamespacedLimaVM: () => Promise.reject(error) });

        await store.dispatch('rdd/limaVMCreate', args);
        expect(calls).toEqual(['createNamespacedConfigMap', 'createNamespacedLimaVM', 'deleteNamespacedConfigMap']);
        expect(fakes.deleteNamespacedConfigMap).toHaveBeenCalledWith({ namespace: 'ns', name: 'vm' });
        expect(store.state.rdd.error).toBe(error);
      });

      it('stops when the ConfigMap cannot be created', async() => {
        const error = new RDDClient.ApiException(409, 'exists', {}, {});
        const { store, calls } = createStore({ createNamespacedConfigMap: () => Promise.reject(error) });

        await store.dispatch('rdd/limaVMCreate', args);
        expect(calls).toEqual(['createNamespacedConfigMap']);
        expect(store.state.rdd.error).toBe(error);
      });

      describe('with createNamespace', () => {
        const newArgs = { ...args, createNamespace: true };

        it('creates the namespace first', async() => {
          const { store, calls, fakes } = createStore({});

          await store.dispatch('rdd/limaVMCreate', newArgs);
          expect(calls).toEqual(['createNamespace', 'createNamespacedConfigMap', 'createNamespacedLimaVM', 'patchNamespacedConfigMap']);
          expect(fakes.createNamespace).toHaveBeenCalledWith({ body: expect.objectContaining({ metadata: { name: 'ns' } }) });
          expect(store.state.rdd.error).toBeUndefined();
        });

        it('stops when the namespace cannot be created', async() => {
          const error = new RDDClient.ApiException(409, 'exists', {}, {});
          const { store, calls } = createStore({ createNamespace: () => Promise.reject(error) });

          await store.dispatch('rdd/limaVMCreate', newArgs);
          expect(calls).toEqual(['createNamespace']);
          expect(store.state.rdd.error).toBe(error);
        });

        it('deletes the namespace when the ConfigMap cannot be created', async() => {
          const error = new RDDClient.ApiException(403, 'forbidden', {}, {});
          const { store, calls, fakes } = createStore({ createNamespacedConfigMap: () => Promise.reject(error) });

          await store.dispatch('rdd/limaVMCreate', newArgs);
          expect(calls).toEqual(['createNamespace', 'createNamespacedConfigMap', 'deleteNamespace']);
          expect(fakes.deleteNamespace).toHaveBeenCalledWith({ name: 'ns' });
          expect(store.state.rdd.error).toBe(error);
        });

        it('deletes the ConfigMap, then the namespace, when the LimaVM cannot be created', async() => {
          const error = new RDDClient.ApiException(409, 'exists', {}, {});
          const notFound = new RDDClient.ApiException(404, 'gone', {}, {});
          const { store, calls } = createStore({
            createNamespacedLimaVM: () => Promise.reject(error),
            deleteNamespace:        () => Promise.reject(notFound),
          });

          await store.dispatch('rdd/limaVMCreate', newArgs);
          expect(calls).toEqual(['createNamespace', 'createNamespacedConfigMap', 'createNamespacedLimaVM', 'deleteNamespacedConfigMap', 'deleteNamespace']);
          expect(store.state.rdd.error).toBe(error);
        });

        it('keeps everything when only the ownership patch fails', async() => {
          const error = new RDDClient.ApiException(500, 'failed', {}, {});
          const { store, calls } = createStore({ patchNamespacedConfigMap: () => Promise.reject(error) });

          await store.dispatch('rdd/limaVMCreate', newArgs);
          expect(calls).toEqual(['createNamespace', 'createNamespacedConfigMap', 'createNamespacedLimaVM', 'patchNamespacedConfigMap']);
          expect(store.state.rdd.error).toBe(error);
        });
      });

      it('deletes no namespace without createNamespace', async() => {
        const error = new RDDClient.ApiException(409, 'exists', {}, {});
        const { store, calls } = createStore({ createNamespacedLimaVM: () => Promise.reject(error) });

        await store.dispatch('rdd/limaVMCreate', { ...args, createNamespace: false });
        expect(calls).not.toContain('createNamespace');
        expect(calls).not.toContain('deleteNamespace');
      });
    });

    describe('limaVMTemplateCheck', () => {
      function checkStore(methods: Record<string, (...args: any[]) => Promise<unknown>> = {}) {
        const calls: string[] = [];
        const record = (method: string, impl: (...args: any[]) => Promise<unknown>) => jest.fn((...args: any[]) => {
          calls.push(method);

          return impl(...args);
        });
        const fakes = {
          patchNamespacedConfigMap: record('patchNamespacedConfigMap', methods.patchNamespacedConfigMap ?? (() => Promise.resolve({}))),
          createNamespacedLimaVM:   record('createNamespacedLimaVM', methods.createNamespacedLimaVM ?? (() => Promise.resolve({}))),
        };

        return { ...makeStore(fakes), calls, fakes };
      }

      /** The headers and signal that a request's middleware sets. */
      function middlewareEffects(options: any) {
        const setHeaderParam = jest.fn();
        const setSignal = jest.fn();

        for (const middleware of options.middleware) {
          middleware.pre({ setHeaderParam, setSignal });
        }

        return { headers: setHeaderParam.mock.calls, signals: setSignal.mock.calls };
      }

      it('applies the draft in default, then dry-runs a LimaVM referencing it in the given namespace', async() => {
        const { store, calls, fakes } = checkStore();
        const { signal } = new AbortController();

        await store.dispatch('rdd/limaVMTemplateCheck', { overlay: 'base: template:fedora\n', namespace: 'work', signal });
        expect(calls).toEqual(['patchNamespacedConfigMap', 'createNamespacedLimaVM']);

        const [applyParams, applyOptions] = fakes.patchNamespacedConfigMap.mock.calls[0];

        expect(applyParams).toEqual(expect.objectContaining({
          namespace: 'default',
          name:      'vm-create-dialog-draft',
          force:     true,
          body:      expect.objectContaining({
            metadata: { name: 'vm-create-dialog-draft', namespace: 'default', labels: { 'lima.rancherdesktop.io/template-draft': 'true' } },
            data:     { template: 'base: template:fedora\n' },
          }),
        }));
        expect(applyParams.fieldManager).toBeTruthy();
        expect(middlewareEffects(applyOptions)).toEqual({
          headers: [['Content-Type', 'application/apply-patch+yaml']],
          signals: [[signal]],
        });

        const [dryRunParams, dryRunOptions] = fakes.createNamespacedLimaVM.mock.calls[0];

        expect(dryRunParams).toEqual({
          namespace: 'work',
          dryRun:    'All',
          body:      expect.objectContaining({
            metadata: { name: 'vm-create-dialog-draft' },
            spec:     { templateRef: { name: 'vm-create-dialog-draft', namespace: 'default' }, running: false },
          }),
        });
        expect(middlewareEffects(dryRunOptions).signals).toEqual([[signal]]);
      });

      it('does not dry-run when the signal aborts after the draft is applied', async() => {
        const controller = new AbortController();
        const { store, calls } = checkStore({
          patchNamespacedConfigMap: () => {
            controller.abort(new Error('newer check'));

            return Promise.resolve({});
          },
        });

        await expect(store.dispatch('rdd/limaVMTemplateCheck', { overlay: '', namespace: 'default', signal: controller.signal }))
          .rejects.toThrow('newer check');
        expect(calls).toEqual(['patchNamespacedConfigMap']);
      });

      it('throws the dry run\'s error', async() => {
        const error = new RDDClient.ApiException(400, 'denied', '{}', {});
        const { store } = checkStore({ createNamespacedLimaVM: () => Promise.reject(error) });

        await expect(store.dispatch('rdd/limaVMTemplateCheck', { overlay: '', namespace: 'default', signal: new AbortController().signal }))
          .rejects.toBe(error);
      });
    });

    describe('limaVMTemplateDraftDelete', () => {
      it('deletes the draft ConfigMap', async() => {
        const deleteNamespacedConfigMap = jest.fn(() => Promise.resolve({}));
        const { store } = makeStore({ deleteNamespacedConfigMap });

        await store.dispatch('rdd/limaVMTemplateDraftDelete');
        expect(deleteNamespacedConfigMap).toHaveBeenCalledWith({ namespace: 'default', name: 'vm-create-dialog-draft' });
      });

      it.each([
        ['ignores a draft that is already gone', 404, false],
        ['throws any other failure', 500, true],
      ])('%s', async(_, code, thrown) => {
        const error = new RDDClient.ApiException(code, 'failed', {}, {});
        const { store } = makeStore({ deleteNamespacedConfigMap: () => Promise.reject(error) });
        const result = store.dispatch('rdd/limaVMTemplateDraftDelete');

        await (thrown ? expect(result).rejects.toBe(error) : expect(result).resolves.toBeUndefined());
      });
    });
  });
});
