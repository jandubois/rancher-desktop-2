// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { enableAutoUnmount, mount } from '@vue/test-utils';

import ResourceSwitcher from '@pkg/components/ResourceSwitcher.vue';
import type { ResourceSwitcherItem } from '@pkg/utils/resourceSwitcher';

function mountSwitcher(items: ResourceSwitcherItem[], activeId = 'b', pageId = 'things') {
  return mount(ResourceSwitcher, {
    props: {
      items, activeId, heading: '2 things', pageId,
    },
  });
}

describe('ResourceSwitcher', () => {
  enableAutoUnmount(afterEach);
  beforeEach(() => sessionStorage.clear());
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

  describe('width', () => {
    // jsdom doesn't lay out the page, so give the parent the width that sets
    // the limit. The list shows at its own width unless a test passes a
    // narrower one.
    function mountInParent(pageId = 'things', shownWidth?: number) {
      const wrapper = mount(ResourceSwitcher, {
        props: {
          items: [], activeId: '', heading: '', pageId,
        },
        attachTo: document.body,
      });
      const nav = wrapper.get('nav').element as HTMLElement;

      Object.defineProperty(wrapper.element.parentElement, 'clientWidth', { value: 600 });
      nav.getBoundingClientRect = () => ({ width: shownWidth ?? parseFloat(nav.style.width) }) as DOMRect;

      return wrapper;
    }

    const widthOf = (wrapper: ReturnType<typeof mountInParent>) => wrapper.get('nav').element.style.width;

    async function dragBy(wrapper: ReturnType<typeof mountInParent>, dx: number) {
      const grab = wrapper.get('[data-testid="resource-switcher-grab"]');

      await grab.trigger('pointerdown', { button: 0, clientX: 100 });
      await grab.trigger('pointermove', { clientX: 100 + dx });
      await grab.trigger('pointerup');
    }

    it('follows a drag and remembers the width for its page only', async() => {
      const wrapper = mountInParent();

      expect(widthOf(wrapper)).toBe('220px');
      await dragBy(wrapper, 30);
      expect(widthOf(wrapper)).toBe('250px');

      expect(widthOf(mountInParent())).toBe('250px');
      expect(widthOf(mountInParent('others'))).toBe('220px');
    });

    it('stays between 140px and half the parent width', async() => {
      const wrapper = mountInParent();

      await dragBy(wrapper, -200);
      expect(widthOf(wrapper)).toBe('140px');
      await dragBy(wrapper, 500);
      expect(widthOf(wrapper)).toBe('300px');
    });

    it('starts a drag from the width on screen when the tabs squeeze the list', async() => {
      sessionStorage.setItem('resourceSwitcherWidths', JSON.stringify({ things: 500 }));
      const wrapper = mountInParent('things', 250);

      await dragBy(wrapper, -10);
      expect(widthOf(wrapper)).toBe('240px');
    });

    it('resets to 220px on a double-click and remembers the reset', async() => {
      const wrapper = mountInParent();

      await dragBy(wrapper, 30);
      await wrapper.get('[data-testid="resource-switcher-grab"]').trigger('dblclick');
      expect(widthOf(wrapper)).toBe('220px');

      expect(widthOf(mountInParent())).toBe('220px');
    });

    it('ignores a drag with a button other than the primary one', async() => {
      const wrapper = mountInParent();
      const grab = wrapper.get('[data-testid="resource-switcher-grab"]');

      await grab.trigger('pointerdown', { button: 2, clientX: 100 });
      await grab.trigger('pointermove', { clientX: 130 });
      await grab.trigger('pointerup');
      expect(widthOf(wrapper)).toBe('220px');
      expect(widthOf(mountInParent())).toBe('220px');
    });

    it('remembers the width when the browser cancels a drag', async() => {
      const wrapper = mountInParent();
      const grab = wrapper.get('[data-testid="resource-switcher-grab"]');

      await grab.trigger('pointerdown', { button: 0, clientX: 100 });
      await grab.trigger('pointermove', { clientX: 130 });
      await grab.trigger('pointercancel');
      await grab.trigger('pointermove', { clientX: 160 });
      expect(widthOf(wrapper)).toBe('250px');
      expect(widthOf(mountInParent())).toBe('250px');
    });
  });
});
