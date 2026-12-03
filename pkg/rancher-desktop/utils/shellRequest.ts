// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

/**
 * The shell target from the list's Shell action, until that target's details
 * page takes the request. It is kept in memory instead of the route's history
 * state. vue-router copies an entry's history state into every later
 * `replace` of that entry, and Back and a reload restore that state. A page
 * restored that way would then find the request again and open a shell.
 */
let requested: string | undefined;

/** Marks the next opening of the target's details page as a request for a shell */
export function requestShell(target: string): void {
  requested = target;
}

/** Whether the list's Shell action is opening the target's details page. Each call clears the request */
export function takeShellRequest(target: string): boolean {
  const result = requested === target;

  requested = undefined;

  return result;
}
