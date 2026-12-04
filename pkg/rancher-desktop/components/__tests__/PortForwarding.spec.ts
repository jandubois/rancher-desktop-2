// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';

import { headerFieldId } from '@pkg/utils/table-views/fields';
import mockModules from '@pkg/utils/testUtils/mockModules';
import { switchableT } from '@pkg/utils/testUtils/translations';

// Renders only the listen port cell of each row.
const viewTableStub = defineComponent({
  name:  'ViewTable',
  props: {
    coreColumns: { type: Array, default: () => [] },
    headers:     { type: Array, default: () => [] },
    rows:        { type: Array, default: () => [] },
  },
  setup(props, { slots }) {
    return () => h('table', props.rows.map(row => slots['col:listenPort']?.({ row })));
  },
});

mockModules({ '@pkg/components/TableViews/ViewTable.vue': viewTableStub });

const { default: PortForwarding } = await import('@pkg/components/PortForwarding.vue');

describe('PortForwarding', () => {
  it('focuses the listen port field of the row being edited', () => {
    const service = {
      namespace: 'default', name: 'web', port: 80, listenPort: 8080,
    };
    const wrapper = mount(PortForwarding as any, {
      attachTo: document.body,
      global:   { mocks: { t: (key: string) => key }, directives: { tooltip: {} } },
      props:    { services: [service], serviceBeingEdited: service },
    });

    expect(document.activeElement).toBe(wrapper.find('input').element);
    wrapper.unmount();
  });

  it('translates its headers after a locale switch', async() => {
    const { t, switchLocale } = switchableT();
    const wrapper = mount(PortForwarding as any, {
      global: { mocks: { t } },
      props:  { services: [] },
    });

    await switchLocale();
    expect(wrapper.getComponent(viewTableStub).props('headers'))
      .toContainEqual(expect.objectContaining({ label: t('portForwarding.manage.table.header.listenPort') }));
  });

  it('keeps the listen port column, which holds the only input for a forward', () => {
    const wrapper = mount(PortForwarding as any, {
      props:  { services: [] },
      global: { mocks: { t: (key: string) => key } },
    });
    const table = wrapper.getComponent(viewTableStub);
    const headers = table.props('headers') as { name: string }[];
    const listenPort = headers.find(header => header.name === 'listenPort')!;

    expect(table.props('coreColumns')).toContain(headerFieldId(listenPort));
  });
});
