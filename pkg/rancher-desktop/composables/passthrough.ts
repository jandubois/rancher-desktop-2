import { computed } from 'vue';
import { useStore } from 'vuex';

/**
 * ControllerManagerInfo describes the data stored in the rdd-controller-manager
 * ConfigMap; this is used to determine the endpoints for the passthroughs.
 */
interface ControllerManagerInfo {
  healthPort:          number;
  metricsPort:         number;
  enabledControllers:  string[];
  enabledPassthroughs: Record<string, string[]>;
  startTime:           string;
  healthEndpoint:      string;
  metricsEndpoint:     string;
  passthroughEndpoint: string;
}

let systemConfigMapsWatched = false;

/**
 * usePassthroughURL calculates the URL for the given controller's passthrough
 * endpoint.
 */
export function usePassthroughURL(controller: string, endpoint: string) {
  const store = useStore();

  // Ensure that we're watching the systemConfigMaps.  We never unwatch it.
  if (!systemConfigMapsWatched) {
    // Temporarily set the flag synchronously; if it fails, we reset it again.
    systemConfigMapsWatched = true;
    store.dispatch('rdd/watchResources', ['systemConfigMaps']).catch(err => {
      systemConfigMapsWatched = false;
      console.error('Error watching systemConfigMaps:', err);
    });
  }

  const kubeConfig = computed(() => store.state['rdd-connection'].config);
  const serverURL = computed(() =>
    (url => url ? new URL(url) : undefined)(kubeConfig.value?.getCurrentCluster()?.server));
  const configMap = computed(() =>
    store.state.rdd.systemConfigMaps?.find(cm => cm.metadata?.name === 'rdd-controller-manager'));
  const info = computed(() => Object.values(configMap.value?.data ?? {})
    .map(entry => {
      try {
        return JSON.parse(entry) as ControllerManagerInfo;
      } catch (ex) {
        return undefined;
      }
    }).map(info => info?.enabledPassthroughs ?? {}));
  const passthroughs = computed(() => Object.assign({}, ...info.value) as typeof info.value[number]);
  const servingController = computed(() => {
    // The mock controller serves some of the engine controller's endpoints,
    // under the same names, for its mock containers. So when it serves this
    // endpoint, use it in place of the engine controller.
    if (controller === 'engine' && passthroughs.value.mock?.includes(endpoint)) {
      return 'mock';
    }
    if (passthroughs.value[controller]?.includes(endpoint)) {
      return controller;
    }
    return undefined;
  });
  return computed(() => {
    if (!serverURL.value || !servingController.value) {
      return undefined;
    }
    return new URL(`/passthrough/${ servingController.value }/${ endpoint }/`, serverURL.value).href;
  });
}
