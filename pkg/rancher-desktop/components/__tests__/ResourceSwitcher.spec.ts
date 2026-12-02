// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { mount } from '@vue/test-utils';

import ResourceSwitcher from '@pkg/components/ResourceSwitcher.vue';
import type { ResourceSwitcherItem } from '@pkg/utils/resourceSwitcher';

function mountSwitcher(items: ResourceSwitcherItem[], activeId = 'b') {
  return mount(ResourceSwitcher, { props: { items, activeId, heading: '2 things' } });
}

describe('ResourceSwitcher', () => {
  it('lists the items under the heading, sorted by label, and marks the active and running ones', () => {
    const wrapper = mountSwitcher([
      { id: 'b', label: 'beta', running: true },
      { id: 'a', label: 'alpha', running: false },
    ]);
    const items = wrapper.findAll('[data-testid="resource-switcher-item"]');

    expect(wrapper.text()).toContain('2 things');
    expect(items.map(item => item.text())).toEqual(['alpha', 'beta']);
    expect(items.map(item => item.attributes('aria-current'))).toEqual([undefined, 'true']);
    expect(items.map(item => item.get('.resource-switcher-dot').classes('running'))).toEqual([false, true]);
  });

  it('marks only the items with a shell session open', () => {
    const wrapper = mountSwitcher([
      { id: 'a', label: 'alpha', shellSessionOpen: true },
      { id: 'b', label: 'beta', shellSessionOpen: false },
      { id: 'c', label: 'gamma' },
    ]);
    const items = wrapper.findAll('[data-testid="resource-switcher-item"]');

    expect(items.map(item => item.find('[data-testid="resource-switcher-shell"]').exists())).toEqual([true, false, false]);
  });

  it('emits the id of a clicked item', async() => {
    const wrapper = mountSwitcher([{ id: 'a', label: 'alpha' }]);

    await wrapper.get('[data-testid="resource-switcher-item"]').trigger('click');
    expect(wrapper.emitted('select')).toEqual([['a']]);
  });

  it('shows group headers only when the items fall into several groups', () => {
    const oneGroup = mountSwitcher([
      { id: 'a', label: 'alpha', group: 'shop' },
      { id: 'b', label: 'beta', group: 'shop' },
    ]);
    const twoGroups = mountSwitcher([
      { id: 'a', label: 'alpha', group: 'shop' },
      { id: 'b', label: 'beta', group: 'blog' },
    ]);

    expect(oneGroup.find('[data-testid="resource-switcher-group"]').exists()).toBe(false);
    expect(twoGroups.findAll('li').map(li => li.text())).toEqual(['blog', 'beta', 'shop', 'alpha']);
  });
});
