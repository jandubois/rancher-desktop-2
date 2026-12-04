// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { flushPromises } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';

import { sectionLink, sectionOf, trackSectionPages, watchDetailsResource } from '@pkg/utils/sectionPages';

import type { Store } from 'vuex';

const page = { template: '<div />' };

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes:  [
      { path: '/General', component: page },
      { path: '/Containers', component: page },
      { path: '/containers/info/:id', component: page, meta: { rememberInSection: true } },
      { path: '/Images', component: page },
      { path: '/images/add', component: page },
      { path: '/images/details/:id', component: page, meta: { rememberInSection: true } },
    ],
  });
}

/** Track a fresh router's navigation, as the main window does */
async function track() {
  const router = makeRouter();

  await router.push('/General');
  const stop = trackSectionPages(router);

  return { router, stop };
}

describe('sectionOf', () => {
  it('finds the section by a case-insensitive prefix', () => {
    expect(sectionOf('/containers/info/web')).toBe('/Containers');
    expect(sectionOf('/Images')).toBe('/Images');
  });

  it('does not match a page outside the sections', () => {
    expect(sectionOf('/RancherManager')).toBeUndefined();
  });
});

describe('trackSectionPages', () => {
  let stop: () => void = () => {};

  beforeEach(() => {
    sessionStorage.clear();
  });
  afterEach(() => {
    stop();
  });

  it('remembers an opted-in page with its query and hash', async() => {
    const tracked = await track();

    stop = tracked.stop;
    await tracked.router.push('/containers/info/web?switcher=open#tab-shell');
    await tracked.router.push('/General');
    expect(sectionLink('/Containers', '/General')).toBe('/containers/info/web?switcher=open#tab-shell');
  });

  it('links to the list from inside the section', async() => {
    const tracked = await track();

    stop = tracked.stop;
    await tracked.router.push('/containers/info/web');
    expect(sectionLink('/Containers', '/containers/info/web')).toBe('/Containers');
  });

  it.each(['/Images', '/images/add'])('forgets the page after a visit to %s', async(path) => {
    const tracked = await track();

    stop = tracked.stop;
    await tracked.router.push('/images/details/alpine');
    await tracked.router.push(path);
    expect(sectionLink('/Images', '/General')).toBe('/Images');
  });

  it('follows a replaced route', async() => {
    const tracked = await track();

    stop = tracked.stop;
    await tracked.router.push('/containers/info/web');
    await tracked.router.replace('/containers/info/web?switcher=open#tab-logs');
    expect(sectionLink('/Containers', '/General')).toBe('/containers/info/web?switcher=open#tab-logs');
  });

  it('reads back what it stored', async() => {
    const first = await track();

    await first.router.push('/containers/info/web#tab-logs');
    first.stop();
    expect(JSON.parse(sessionStorage.getItem('sectionPages') ?? '')).toEqual({ '/Containers': '/containers/info/web#tab-logs' });

    sessionStorage.setItem('sectionPages', JSON.stringify({ '/Images': '/images/details/alpine' }));
    stop = (await track()).stop;
    expect(sectionLink('/Images', '/General')).toBe('/images/details/alpine');
    expect(sectionLink('/Containers', '/General')).toBe('/Containers');
  });

  it('ignores a corrupt stored value', async() => {
    sessionStorage.setItem('sectionPages', '{not json');
    stop = (await track()).stop;
    expect(sectionLink('/Containers', '/General')).toBe('/Containers');
  });
});

describe('watchDetailsResource', () => {
  it('sets loaded but stays on the page when the first list load fails', async() => {
    const router = makeRouter();
    const store = {
      dispatch: (action: string) => action.endsWith('/waitForResources') ? Promise.reject(new Error('watch failed')) : Promise.resolve(),
    } as unknown as Store<any>;

    await router.push('/containers/info/web');
    const watch = watchDetailsResource(store, router, {
      module: 'container-engine', resource: 'containers', isMissing: () => true, onError: () => {},
    });

    await flushPromises();
    expect(watch.loaded.value).toBe(true);
    expect(router.currentRoute.value.path).toBe('/containers/info/web');
  });
});
