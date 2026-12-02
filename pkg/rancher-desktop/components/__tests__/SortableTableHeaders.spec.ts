// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { mount } from '@vue/test-utils';

import cleanHtmlDirective from '@pkg/plugins/clean-html-directive';
import mockModules from '@pkg/utils/testUtils/mockModules';
import { sortableTableGlobal } from '@pkg/utils/testUtils/sortableTable';

const componentStub = { template: '<div />' };

mockModules({
  '@pkg/components/BadgeState.vue':          componentStub,
  '@pkg/components/Banner.vue':              componentStub,
  '@pkg/components/form/Checkbox.vue':       componentStub,
  '@pkg/components/form/LabeledTooltip.vue': componentStub,
});

const { default: SortableTable } = await import('@pkg/components/SortableTable/index.vue');

it('leaves a header blank when its label is empty', () => {
  // The stubbed clean-html directive renders every header empty, so use the
  // real one to see the labels.
  const { directives: { 'clean-html': _, ...directives }, ...global } = sortableTableGlobal();
  const wrapper = mount(SortableTable as any, {
    props: {
      headers:      [{ name: 'state' }, { name: 'shell', label: '' }],
      keyField:     'id',
      rows:         [],
      rowsPerPage:  10,
      rowActions:   false,
      tableActions: false,
      search:       false,
    },
    global: { ...global, directives, plugins: [...global.plugins, cleanHtmlDirective] },
  });

  expect(wrapper.findAll('thead th').map(th => th.text())).toEqual(['State', '']);
});
