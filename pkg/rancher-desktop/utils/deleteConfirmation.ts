/*
Copyright © 2026 SUSE LLC

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import store from '@pkg/entry/store';
import { ipcRenderer } from '@pkg/utils/ipcRenderer';

/**
 * The most names a delete confirmation lists. A native message box grows with
 * its text, so a long list pushes the buttons off the screen.
 */
const maxListedNames = 20;

/**
 * List the names of the items to delete, one per line, for a confirmation
 * dialog's detail text. When there are more than maxListedNames, list only the
 * first maxListedNames and end with a line that counts the rest, such as
 * "and 3 more".
 */
export function listNamesToDelete(names: string[]): string {
  const listed = names.slice(0, maxListedNames);

  if (names.length > listed.length) {
    listed.push(store.getters['i18n/t']('generic.andMore', { count: names.length - listed.length }));
  }

  return listed.join('\n');
}

export interface DeleteConfirmationOptions {
  /** The dialog title. */
  title:   string;
  /** The question, with the count already filled in. */
  message: string;
  /** Label of the button that deletes, including its access key. */
  confirm: string;
  /** Label of the button that cancels. */
  cancel:  string;
  /** Names of the items to delete, listed under the question by listNamesToDelete. */
  names:   string[];
}

/**
 * Ask the user to confirm deleting the named items. Cancel is both the default
 * button and the escape route, so dismissing the dialog deletes nothing.
 * @returns Whether the user chose to delete them.
 */
export async function showDeleteConfirmation(options: DeleteConfirmationOptions): Promise<boolean> {
  const acceptId = 0;
  const cancelId = 1;
  const result = await ipcRenderer.invoke('show-message-box', {
    type:    'question',
    title:   options.title,
    message: options.message,
    detail:  listNamesToDelete(options.names),
    buttons: Object.assign([], {
      [acceptId]: options.confirm,
      [cancelId]: options.cancel,
    }),
    defaultId:           cancelId,
    cancelId,
    normalizeAccessKeys: true,
  });

  return result.response !== cancelId;
}
