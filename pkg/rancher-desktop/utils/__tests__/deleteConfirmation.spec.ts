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

import { jest } from '@jest/globals';

import mockModules from '@pkg/utils/testUtils/mockModules';
import { t } from '@pkg/utils/testUtils/translations';

const showMessageBox = jest.fn<(channel: string, options: any) => Promise<{ response: number }>>();

mockModules({
  '@pkg/entry/store':       { default: { getters: { 'i18n/t': t } } },
  '@pkg/utils/ipcRenderer': { ipcRenderer: { invoke: showMessageBox } },
});

const { showDeleteConfirmation } = await import('@pkg/utils/deleteConfirmation');

describe('showDeleteConfirmation', () => {
  const names = (count: number) => Array.from({ length: count }, (_, i) => `name${ i + 1 }`);

  async function detailFor(count: number) {
    showMessageBox.mockResolvedValue({ response: 1 });
    await showDeleteConfirmation({
      title: 'title', message: 'message', confirm: 'confirm', cancel: 'cancel', names: names(count),
    });

    return showMessageBox.mock.lastCall?.[1].detail;
  }

  it('lists 20 names in full', async() => {
    await expect(detailFor(20)).resolves.toBe(names(20).join('\n'));
  });

  it('lists the first 20 names and counts the rest', async() => {
    await expect(detailFor(23)).resolves.toBe(`${ names(20).join('\n') }\nand 3 more`);
  });
});
