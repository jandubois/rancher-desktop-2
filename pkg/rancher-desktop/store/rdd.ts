import { watch } from 'vue';
import { Plugin } from 'vuex';

import type { RootState } from '@pkg/entry/store';
import { defineResource, isNotFound, resourceMutations, resourceState, resourceWatchActions } from '@pkg/store/rddConnection';
import { ActionTree, GetterTree, MutationsType } from '@pkg/store/ts-helpers';
import ipcRenderer from '@pkg/utils/ipcRenderer';
import { LIMA_TEMPLATE_LIBRARY_LABEL, LIMA_TEMPLATE_LIBRARY_NAMESPACE } from '@pkg/utils/limaTemplates';
import type { VMCreateDialogResult } from '@pkg/utils/vmCreateDialog';
import * as RDDClient from '@rdd-client';

type RDDState = ReturnType<typeof state>;

const resources = [
  defineResource({
    name:       'namespaces',
    type:       'Namespace',
    path:       () => '/api/v1/namespaces',
    makeClient: config => config.makeApiClient(RDDClient.CoreV1Api),
  }),
  defineResource({
    name:       'systemConfigMaps',
    type:       'ConfigMap',
    path:       () => '/api/v1/namespaces/rdd-system/configmaps',
    makeClient: config => config.makeApiClient(RDDClient.CoreV1Api),
    list:       client => client.listNamespacedConfigMap({ namespace: 'rdd-system' }),
  }),
  defineResource({
    name:          'limaTemplates',
    type:          'ConfigMap',
    path:          () => `/api/v1/namespaces/${ LIMA_TEMPLATE_LIBRARY_NAMESPACE }/configmaps`,
    labelSelector: () => `${ LIMA_TEMPLATE_LIBRARY_LABEL }=true`,
    makeClient:    config => config.makeApiClient(RDDClient.CoreV1Api),
    list:          (client, { labelSelector }) => client.listNamespacedConfigMap({ namespace: LIMA_TEMPLATE_LIBRARY_NAMESPACE, labelSelector }),
  }),
  defineResource({
    name:       'apps',
    type:       'App',
    path:       () => '/apis/app.rancherdesktop.io/v1alpha1/apps',
    makeClient: config => config.makeApiClient(RDDClient.AppRancherdesktopIoV1alpha1Api),
  }),
  defineResource({
    name:       'hostInfos',
    type:       'HostInfo',
    path:       () => '/apis/rdd.rancherdesktop.io/v1alpha1/hostinfos',
    makeClient: config => config.makeApiClient(RDDClient.RddRancherdesktopIoV1alpha1Api),
  }),
  defineResource({
    name:       'limaVMs',
    type:       'LimaVM',
    path:       () => '/apis/lima.rancherdesktop.io/v1alpha1/limavms',
    makeClient: config => config.makeApiClient(RDDClient.LimaRancherdesktopIoV1alpha1Api),
    list:       client => client.listLimaVMForAllNamespaces(),
  }),
  defineResource({
    name:       'rancherManagers',
    type:       'RancherManager',
    path:       () => '/apis/app.rancherdesktop.io/v1alpha1/ranchermanagers',
    makeClient: config => config.makeApiClient(RDDClient.AppRancherdesktopIoV1alpha1Api),
  }),
] as const;

/**
 * The name of the draft ConfigMap and dry-run LimaVM that check the Create VM
 * dialog's template overlay.  At most one Create VM dialog is open, so one
 * name is enough.
 */
const templateDraftName = 'vm-create-dialog-draft';
/** The draft ConfigMap's namespace, which always exists. */
const templateDraftNamespace = 'default';
/** The field manager of the draft ConfigMap's server-side apply. */
const templateDraftFieldManager = 'rancher-desktop-vm-create-dialog';

/** Request options that abort the request when `signal` aborts. */
function signalOptions(signal: AbortSignal): RDDClient.ConfigurationOptions<RDDClient.ObservableMiddleware> {
  const middleware: RDDClient.ObservableMiddleware = {
    pre(context) {
      context.setSignal(signal);

      return new RDDClient.Observable(Promise.resolve(context));
    },
    post(context) {
      return new RDDClient.Observable(Promise.resolve(context));
    },
  };

  return { middleware: [middleware], middlewareMergeStrategy: 'append' };
}

/** The name of the RancherManager singleton, which rdd creates only on macOS. */
export const RancherManagerName = 'rancher-manager';

export const state = () => ({
  ...resourceState(resources),
  error: undefined as Error | undefined,
});

export const getters = {
  app(state) {
    // App is a singleton, so just return the first one.
    return state.apps?.find(app => !!app);
  },
  status(state, getters) {
    return function(type: string) {
      const app: RDDClient.IoRancherdesktopAppV1alpha1App | undefined = getters.app;
      const conditions = app?.status?.conditions;
      return conditions?.find((condition) => condition.type === type)?.status === 'True';
    };
  },
  settled(state, getters) {
    return getters.status('Settled');
  },
  rancherManager(state): RDDClient.IoRancherdesktopAppV1alpha1RancherManager | undefined {
    return state.rancherManagers?.find(item => item.metadata?.name === RancherManagerName);
  },
} satisfies GetterTree<RDDState>;

export const mutations = {
  ...resourceMutations(resources),
  SET_ERROR(state, error: Error | undefined) {
    state.error = error;
  },
} satisfies MutationsType<RDDState>;

export const actions = {
  ...resourceWatchActions('rdd', resources),

  /** Ensure that the app exists; the VM will not be touched. */
  async ensureAppExists({ dispatch, getters, rootState, commit }) {
    for (let attempt = 0; true; attempt++) {
      try {
        await dispatch('waitForResources', ['apps']);
        commit('SET_ERROR', undefined);
        break;
      } catch (error) {
        console.error('Error waiting for app resource:', error);
        commit('SET_ERROR', error as Error);
        // Quick exponential backoff; we will loop forever until success.
        const delay = Math.min(2 ** attempt * 1_000, 30_000);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }

    const { config } = rootState['rdd-connection'];
    const client = config.makeApiClient(RDDClient.AppRancherdesktopIoV1alpha1Api);

    let app = getters.app;
    while (!app?.metadata?.name) {
      try {
        await client.createApp({
          body: {
            kind:       'App',
            apiVersion: 'app.rancherdesktop.io/v1alpha1',
            metadata:   {
              name: 'app',
            },
            spec: {
              running: false,
            },
          },
        });
      } catch (err) {
        if (err instanceof Error && 'code' in err && err.code === 409) {
          // HTTP 409 Conflict means the app already exists; that would mean we
          // hit a TOCTTOU race, at which point we can ignore it and just set it
          // to running.
        } else {
          console.error('Failed to create app, will retry:', err);
          commit('SET_ERROR', err as Error);
          return false;
        }
      }
      // We need a slight pause to ensure that the watch has managed to pick
      // up the new app.
      await new Promise(resolve => setTimeout(resolve, 100));
      app = getters.app;
    }
    return true;
  },

  /** Ensure that the application is started. */
  async ensureAppStarted({ dispatch, getters, rootState, commit }) {
    // Ensure the app exists.
    const succeeded = await dispatch('ensureAppExists');

    if (!succeeded) {
      // We failed to create the app, and an error has been set.
      return;
    }

    // Start the app.
    const { config } = rootState['rdd-connection'];
    const client = config.makeApiClient(RDDClient.AppRancherdesktopIoV1alpha1Api);
    const app = getters.app;

    if (app?.metadata?.name === undefined) {
      throw new Error('Failed to get app metadata');
    }

    await client.patchApp(
      { name: app.metadata.name, body: { spec: { running: true } } },
      RDDClient.setHeaderOptions('Content-Type', RDDClient.PatchStrategy.MergePatch),
    ).catch((err: Error) => {
      console.error(err);
      commit('SET_ERROR', err);
    });
  },

  /** Ask the LimaVM controller to start or stop the given LimaVM. */
  async limaVMSetRunning({ rootState, commit }, { namespace, name, running }: { namespace: string, name: string, running: boolean }) {
    const { config } = rootState['rdd-connection'];
    const client = config.makeApiClient(RDDClient.LimaRancherdesktopIoV1alpha1Api);

    await client.patchNamespacedLimaVM(
      { namespace, name, body: { spec: { running } } },
      RDDClient.setHeaderOptions('Content-Type', RDDClient.PatchStrategy.MergePatch),
    ).catch((err: Error) => {
      commit('SET_ERROR', err);
    });
  },

  /** Delete the given LimaVM. */
  async limaVMDelete({ rootState, commit }, { namespace, name }: { namespace: string, name: string }) {
    const { config } = rootState['rdd-connection'];
    const client = config.makeApiClient(RDDClient.LimaRancherdesktopIoV1alpha1Api);

    await client.deleteNamespacedLimaVM({ namespace, name }).catch((err: Error) => {
      if (!isNotFound(err)) {
        commit('SET_ERROR', err);
      }
    });
  },

  /**
   * Create a LimaVM from a library template, as `rdd limavm create` does: a
   * ConfigMap holding the template, then the LimaVM referring to it, which
   * then owns the ConfigMap so that deleting the VM deletes it too.  With
   * `createNamespace` it first creates the namespace, and deletes it again
   * when the ConfigMap or the LimaVM cannot be created.
   */
  async limaVMCreate({ rootState, commit }, {
    namespace, createNamespace, name, overlay, running,
  }: Omit<VMCreateDialogResult, 'createNamespace'> & { createNamespace?: boolean }) {
    const { config } = rootState['rdd-connection'];
    const coreClient = config.makeApiClient(RDDClient.CoreV1Api);
    const limaClient = config.makeApiClient(RDDClient.LimaRancherdesktopIoV1alpha1Api);
    const deleteNamespace = async() => {
      if (!createNamespace) {
        return;
      }
      await coreClient.deleteNamespace({ name: namespace }).catch((deleteErr: Error) => {
        if (!isNotFound(deleteErr)) {
          console.error(deleteErr);
        }
      });
    };

    if (createNamespace) {
      try {
        await coreClient.createNamespace({
          body: { apiVersion: 'v1', kind: 'Namespace', metadata: { name: namespace } },
        });
      } catch (err) {
        commit('SET_ERROR', err as Error);

        return;
      }
    }

    try {
      await coreClient.createNamespacedConfigMap({
        namespace,
        body: {
          apiVersion: 'v1',
          kind:       'ConfigMap',
          metadata:   { name },
          data:       { template: overlay },
        },
      });
    } catch (err) {
      await deleteNamespace();
      commit('SET_ERROR', err as Error);

      return;
    }

    let vm: RDDClient.IoRancherdesktopLimaV1alpha1LimaVM;

    try {
      vm = await limaClient.createNamespacedLimaVM({
        namespace,
        body: {
          apiVersion: 'lima.rancherdesktop.io/v1alpha1',
          kind:       'LimaVM',
          metadata:   { name },
          spec:       { templateRef: { name }, running },
        },
      });
    } catch (err) {
      await coreClient.deleteNamespacedConfigMap({ namespace, name }).catch((deleteErr: Error) => {
        if (!isNotFound(deleteErr)) {
          console.error(deleteErr);
        }
      });
      await deleteNamespace();
      commit('SET_ERROR', err as Error);

      return;
    }

    const ownerReferences = [{
      apiVersion:         'lima.rancherdesktop.io/v1alpha1',
      kind:               'LimaVM',
      name,
      uid:                vm.metadata?.uid,
      controller:         true,
      blockOwnerDeletion: true,
    }];

    await coreClient.patchNamespacedConfigMap(
      { namespace, name, body: { metadata: { ownerReferences } } },
      RDDClient.setHeaderOptions('Content-Type', RDDClient.PatchStrategy.MergePatch),
    ).catch((err: Error) => {
      commit('SET_ERROR', err);
    });
  },

  /**
   * Check a new VM's template overlay the way creating the VM would.  The LimaVM
   * webhook merges and validates a template only when the ConfigMap in its
   * templateRef exists.  So this stores the overlay in a draft ConfigMap in
   * `default`, then dry-runs a LimaVM that references the draft.  A dry run in a
   * namespace that doesn't exist yet fails, so for a new namespace the dialog
   * passes `default`.  The webhook looks up file paths in the overlay among
   * the library ConfigMaps of the draft's namespace, `default`, but creating
   * the VM looks them up in the VM's own namespace.  So for an overlay with a
   * file path, the check and the create can give different results.
   *
   * It throws the dry run's error when the check fails, and the signal's
   * reason when `signal` aborts.
   */
  async limaVMTemplateCheck({ dispatch }, { overlay, namespace, signal }: { overlay: string, namespace: string, signal: AbortSignal }) {
    const config: RDDClient.KubeConfig = await dispatch('rdd-connection/fetchConfig', undefined, { root: true });
    const coreClient = config.makeApiClient(RDDClient.CoreV1Api);
    const limaClient = config.makeApiClient(RDDClient.LimaRancherdesktopIoV1alpha1Api);

    signal.throwIfAborted();
    // The draft must not have the template-configmap label, because rdd's
    // template validator rejects an overlay that has a `base`.
    await coreClient.patchNamespacedConfigMap(
      {
        namespace:    templateDraftNamespace,
        name:         templateDraftName,
        fieldManager: templateDraftFieldManager,
        force:        true,
        body:         {
          apiVersion: 'v1',
          kind:       'ConfigMap',
          metadata:   {
            name:      templateDraftName,
            namespace: templateDraftNamespace,
            labels:    { 'lima.rancherdesktop.io/template-draft': 'true' },
          },
          data: { template: overlay },
        },
      },
      RDDClient.setHeaderOptions('Content-Type', RDDClient.PatchStrategy.ServerSideApply, signalOptions(signal)),
    );
    signal.throwIfAborted();
    await limaClient.createNamespacedLimaVM(
      {
        namespace,
        dryRun: 'All',
        body:   {
          apiVersion: 'lima.rancherdesktop.io/v1alpha1',
          kind:       'LimaVM',
          metadata:   { name: templateDraftName },
          spec:       { templateRef: { name: templateDraftName, namespace: templateDraftNamespace }, running: false },
        },
      },
      signalOptions(signal),
    );
  },

  /** Delete the draft ConfigMap of limaVMTemplateCheck, if there is one. */
  async limaVMTemplateDraftDelete({ dispatch }) {
    const config: RDDClient.KubeConfig = await dispatch('rdd-connection/fetchConfig', undefined, { root: true });
    const coreClient = config.makeApiClient(RDDClient.CoreV1Api);

    await coreClient.deleteNamespacedConfigMap({ namespace: templateDraftNamespace, name: templateDraftName }).catch((err: Error) => {
      if (!isNotFound(err)) {
        throw err;
      }
    });
  },

  /** Merge the given fields into the RancherManager's spec. */
  async patchRancherManagerSpec({ rootState }, spec: RDDClient.IoRancherdesktopAppV1alpha1RancherManagerSpec) {
    const { config } = rootState['rdd-connection'];
    const client = config.makeApiClient(RDDClient.AppRancherdesktopIoV1alpha1Api);

    await client.patchRancherManager(
      { name: RancherManagerName, body: { spec } },
      RDDClient.setHeaderOptions('Content-Type', RDDClient.PatchStrategy.MergePatch),
    );
  },
} satisfies ActionTree<RDDState, RootState, typeof mutations, typeof getters>;

export const plugins: Plugin<RootState>[] = [
  // Start watching resources immediately.
  function(store) {
    store.dispatch('rdd/setupResourceWatch', {
      callback: (error: Error) => {
        console.error('Error watching RDD resources:', error);
        store.commit('rdd/SET_ERROR', error);
      },
    }).catch((error: Error) => {
      console.error('Failed to set up watch for RDD resources:', error);
      store.commit('rdd/SET_ERROR', error);
    });
  },
  // When the app state changes, tell the backend about it.
  function(store) {
    watch(
      [() => !!store.state.rdd.apps, () => store.getters['rdd/app']],
      ([loaded, app]: [boolean, RDDClient.IoRancherdesktopAppV1alpha1App | undefined]) => {
        if (!loaded) {
          // The main process stops Steve on an empty report, so do not send
          // one before this window has listed the Apps.
          return;
        }
        const conditions = app?.status?.conditions ?? [];
        const data = Object.fromEntries(conditions.map(condition => {
          const { type, status, reason } = condition;
          const mappedStatus = {
            True:    true,
            False:   false,
            Unknown: undefined,
          }[status];
          return [type, [mappedStatus, reason] as const] as const;
        }));
        ipcRenderer.send('backend/app-status-changed', data);
      },
    );
  },
];
