import mockModules from '@pkg/utils/testUtils/mockModules';

const enabledPassthroughs = { engine: ['logs', 'exec'], limavm: ['logs', 'shell'] };
const store = {
  dispatch: () => Promise.resolve(),
  state:    {
    'rdd-connection': { config: { getCurrentCluster: () => ({ server: 'https://rdd.test' }) } },
    rdd:              {
      systemConfigMaps: [{
        metadata: { name: 'rdd-controller-manager' },
        data:     { manager: JSON.stringify({ enabledPassthroughs }) },
      }],
    },
  },
};

mockModules({ vuex: { useStore: () => store } });

const { usePassthroughURL } = await import('../passthrough');

describe('usePassthroughURL', () => {
  beforeEach(() => {
    store.state.rdd.systemConfigMaps[0].data.manager = JSON.stringify({ enabledPassthroughs });
  });

  it('picks the named controller when several serve the endpoint', () => {
    expect(usePassthroughURL('limavm', 'logs').value).toBe('https://rdd.test/passthrough/limavm/logs/');
    expect(usePassthroughURL('engine', 'logs').value).toBe('https://rdd.test/passthrough/engine/logs/');
  });

  it('picks the mock controller in place of the engine, and leaves limavm alone, when the mock serves the endpoint', () => {
    store.state.rdd.systemConfigMaps[0].data.manager = JSON.stringify({
      enabledPassthroughs: { ...enabledPassthroughs, mock: ['logs'] },
    });
    expect(usePassthroughURL('engine', 'logs').value).toBe('https://rdd.test/passthrough/mock/logs/');
    expect(usePassthroughURL('limavm', 'logs').value).toBe('https://rdd.test/passthrough/limavm/logs/');
  });

  it('returns undefined when only another controller serves the endpoint', () => {
    expect(usePassthroughURL('limavm', 'exec').value).toBeUndefined();
  });
});
