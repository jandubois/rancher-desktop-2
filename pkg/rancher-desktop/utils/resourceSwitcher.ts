// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

/**
 * Route query parameters for the resource switcher list on a details page.
 * `switcher=open` opens the list. Each `selected` parameter names an item to
 * list, and without any, the list shows every resource.
 */

import type { LocationQuery, LocationQueryRaw } from 'vue-router';

/** An entry in a ResourceSwitcher list. */
export interface ResourceSwitcherItem {
  id:                string;
  label:             string;
  /**
   * Whether the resource is running. The list shows a filled dot when true
   * and a hollow one when false. Leave it out for a resource that doesn't run
   * at all, such as an image, and the list doesn't show a dot.
   */
  running?:          boolean;
  /**
   * Whether the resource has a shell session open. When true, the list shows
   * the shell icon with a dot, as the shell button in a table row does.
   */
  shellSessionOpen?: boolean;
  /** The group to list the item under. */
  group?:            string;
}

export const SWITCHER_QUERY = 'switcher';
export const SELECTED_QUERY = 'selected';

export function isSwitcherOpen(query: LocationQuery): boolean {
  return query[SWITCHER_QUERY] === 'open';
}

/**
 * @returns The ids in the query's `selected` parameter, or undefined when the
 * query lacks that parameter. vue-router gives one value as a string and
 * several as an array.
 */
export function selectedIds(query: LocationQuery): string[] | undefined {
  const selected = query[SELECTED_QUERY];

  if (selected === undefined) {
    return undefined;
  }
  return (Array.isArray(selected) ? selected : [selected]).filter((id): id is string => !!id);
}

/**
 * @returns A query that opens the switcher list on the selected ids plus the
 * opened one, or an empty query when `selected` is empty.
 */
export function switcherQuery(selected: string[], opened: string): LocationQueryRaw {
  if (!selected.length) {
    return {};
  }
  return {
    [SELECTED_QUERY]: selected.includes(opened) ? selected : [...selected, opened],
    [SWITCHER_QUERY]: 'open',
  };
}
