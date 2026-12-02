// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { mount, shallowMount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';

import PortForwarding from '@pkg/components/PortForwarding.vue';
import { switchableT } from '@pkg/utils/testUtils/translations';

// Replaces SortableTable and renders only the listen port cell of each row.
const TableStub = defineComponent({
  props: { rows: { type: Array, default: () => [] } },
  setup(props, { slots }) {
    return () => h('div', props.rows.map(row => slots['col:listenPort']?.({ row })));
  },
});

describe('PortForwarding', () => {
  it('focuses the listen port field of the row being edited', () => {
    const service = {
      namespace: 'default', name: 'web', port: 80, listenPort: 8080,
    };
    const wrapper = mount(PortForwarding, {
      attachTo: document.body,
      global:   {
        mocks: { t: (key: string) => key }, stubs: { SortableTable: TableStub }, directives: { tooltip: {} },
      },
      props: { services: [service], serviceBeingEdited: service },
    });

    expect(document.activeElement).toBe(wrapper.find('input').element);
    wrapper.unmount();
  });

  it('translates its headers after a locale switch', async() => {
    const { t, switchLocale } = switchableT();
    const wrapper = shallowMount(PortForwarding, {
      global: { mocks: { t } },
      props:  { services: [] },
    });

    await switchLocale();
    expect(wrapper.getComponent({ name: 'SortableTable' }).props('headers'))
      .toContainEqual(expect.objectContaining({ label: t('portForwarding.manage.table.header.listenPort') }));
  });
});
