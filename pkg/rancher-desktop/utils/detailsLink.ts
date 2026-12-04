// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

/** Helpers for opening a resource's details page from a list page. */

import { isSelectionClick } from '@pkg/utils/platform';

/**
 * Open the details page for a plain click on a link. A click that changes the
 * table's selection is left to the table.
 */
export function openOnPlainClick(event: MouseEvent, open: () => void): void {
  if (isSelectionClick(event)) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  open();
}

/**
 * Return the row of `shown` that has the same key as one of `rows` and is
 * nearest the top. `shown` holds the table's drawn rows, top to bottom. When
 * `shown` doesn't hold any of `rows`, return the first of `rows`.
 */
export function topmostDrawn<T>(shown: readonly T[], rows: T[], key: (row: T) => string | undefined): T {
  const keys = rows.map(key);

  return shown.find(row => keys.includes(key(row))) ?? rows[0];
}
