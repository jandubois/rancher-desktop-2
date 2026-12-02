// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import { jest } from '@jest/globals';
import { mount } from '@vue/test-utils';

import ShellSessionButton from '@pkg/components/ShellSessionButton.vue';
import { t } from '@pkg/utils/testUtils/translations';

function mountButton(props: Record<string, unknown> = {}) {
  return mount(ShellSessionButton, {
    props,
    global: { directives: { tooltip: {} }, mocks: { t } },
  });
}

describe('ShellSessionButton', () => {
  it('offers to open a shell when no session is open', () => {
    const button = mountButton().get('button');

    expect(button.find('[data-testid="shell-session-dot"]').exists()).toBe(false);
    expect(button.attributes('aria-label')).toBe('Open a shell');
  });

  it('shows the dot and offers to reattach when a session is open', () => {
    const button = mountButton({ open: true }).get('button');

    expect(button.find('[data-testid="shell-session-dot"]').exists()).toBe(true);
    expect(button.attributes('aria-label')).toBe('Reattach to the running shell');
  });

  it('is disabled when asked', () => {
    expect(mountButton({ disabled: true }).get('button').attributes()).toHaveProperty('disabled');
  });

  it('says the shell is unavailable when disabled, even with a session open', () => {
    const button = mountButton({ open: true, disabled: true }).get('button');

    expect(button.attributes('aria-label')).toBe('Shell available only while running');
  });

  it('emits a click that does not reach the row', async() => {
    const rowClick = jest.fn();
    const wrapper = mount({
      components: { ShellSessionButton },
      template:   '<div @click="rowClick"><shell-session-button /></div>',
      methods:    { rowClick },
    }, { global: { directives: { tooltip: {} }, mocks: { t } } });

    await wrapper.get('button').trigger('click');

    expect(wrapper.findComponent(ShellSessionButton).emitted('click')).toHaveLength(1);
    expect(rowClick).not.toHaveBeenCalled();
  });
});
