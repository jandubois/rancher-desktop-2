// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import isPlainObject from 'lodash/isPlainObject';
import pickBy from 'lodash/pickBy';
import { reactive, ref } from 'vue';

import { mainRoutes } from '@pkg/window/constants';

import type { Ref } from 'vue';
import type { RouteLocationNormalized, Router } from 'vue-router';
import type { Store } from 'vuex';

declare module 'vue-router' {
  interface RouteMeta {
    /** A visit to another section and back returns to this page instead of the section's list */
    rememberInSection?: boolean;
  }
}

/** The `sessionStorage` key that holds `{ <section route>: <fullPath of its remembered page> }` */
const STORAGE_KEY = 'sectionPages';

function readStored(): Record<string, string> {
  try {
    const stored = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}');

    return isPlainObject(stored) ? pickBy(stored, (value) => typeof value === 'string') : {};
  } catch {
    return {};
  }
}

/** The in-memory copy of the stored map, reactive so that nav links follow it */
const remembered = reactive<Record<string, string>>({});

/** Whether the path belongs to the section, e.g. `/images/add` to `/Images` */
export function isInSection(path: string, section: string): boolean {
  return path.toLowerCase().startsWith(section.toLowerCase());
}

/** The main window section (a `mainRoutes` route) that the path belongs to, if any */
export function sectionOf(path: string): string | undefined {
  return mainRoutes.map(({ route }) => route).find(section => isInSection(path, section));
}

/**
 * The target of a link to the section. That is the section's remembered
 * page, or its list if it doesn't have one. From inside the section the
 * target is the list, because the remembered page is then the page already
 * shown.
 */
export function sectionLink(section: string, currentPath: string): string {
  return isInSection(currentPath, section) ? section : remembered[section] ?? section;
}

function record(to: RouteLocationNormalized) {
  const section = sectionOf(to.path);

  if (!section) {
    return;
  }
  if (to.meta.rememberInSection) {
    remembered[section] = to.fullPath;
  } else {
    delete remembered[section];
  }
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(remembered));
}

/**
 * Remembers each section's last page while the main window is open, if that
 * page sets `meta.rememberInSection`. Returns the function that stops it.
 */
export function trackSectionPages(router: Router): () => void {
  for (const section of Object.keys(remembered)) {
    delete remembered[section];
  }
  Object.assign(remembered, readStored());
  record(router.currentRoute.value);

  return router.afterEach((to, _from, failure) => {
    if (!failure) {
      record(to);
    }
  });
}

/**
 * Replaces the current details page with its section's list if the page's
 * resource is missing once `loaded` resolves. It leaves the page alone if
 * `loaded` rejects, or if by then the page has closed or switched to another
 * resource.
 */
async function leaveIfMissing(router: Router, loaded: Promise<unknown>, isMissing: () => boolean, isUnmounted: () => boolean): Promise<void> {
  const { path } = router.currentRoute.value;
  const section = sectionOf(path);

  try {
    await loaded;
  } catch {
    return;
  }
  if (section && !isUnmounted() && router.currentRoute.value.path === path && isMissing()) {
    await router.replace(section);
  }
}

export interface DetailsResourceWatch {
  /**
   * True once the page can decide from the store's list. That happens when
   * this watch's own list has arrived, or when its first load has failed.
   * After a failed list load, the store reconnects the watch and refills the
   * list.
   */
  loaded: Readonly<Ref<boolean>>;
  /** Stops the watch; the page calls this when it closes */
  stop:   () => void;
}

/**
 * Watches the resource list behind a details page, and opens the section's
 * list instead when the page's resource is missing from it. The store can
 * still hold the list from an earlier watch, so the check and `loaded` wait
 * for this watch's own list. If that first load fails, `loaded` turns true
 * anyway but the page stays, because the list may be incomplete.
 */
export function watchDetailsResource(store: Store<any>, router: Router, {
  module, resource, isMissing, onError,
}: {
  module:    string;
  resource:  string;
  isMissing: () => boolean;
  onError:   (error: unknown) => void;
}): DetailsResourceWatch {
  const loaded = ref(false);
  let stopped = false;
  const watching = store.dispatch(`${ module }/watchResources`, [resource]);
  const listed = watching.then(() => store.dispatch(`${ module }/waitForResources`, [resource]));

  watching.catch(onError);
  listed.finally(() => {
    loaded.value = !stopped;
  }).catch(() => { /* the watch reports its own error */ });
  leaveIfMissing(router, listed, isMissing, () => stopped);

  return {
    loaded,
    stop() {
      stopped = true;
      store.dispatch(`${ module }/unwatchResources`, [resource]).catch((error: unknown) => console.error(error));
    },
  };
}
