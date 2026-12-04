import { flushPromises, mount } from '@vue/test-utils';

import RdInput from '@pkg/components/RdInput.vue';

function setup(attrs: Record<string, unknown>) {
  return mount(RdInput, {
    attrs,
    global: { directives: { tooltip: {} } },
  });
}

describe('RdInput', () => {
  it('renders a stepper beside a number field', () => {
    const wrapper = setup({ type: 'number' });

    expect(wrapper.findComponent({ name: 'rd-stepper' }).exists()).toBe(true);
  });

  it('does not render a stepper beside a text field', () => {
    const wrapper = setup({ type: 'text' });

    expect(wrapper.findComponent({ name: 'rd-stepper' }).exists()).toBe(false);
  });

  it('disables the stepper of a locked field', () => {
    const wrapper = mount(RdInput, {
      attrs:  { type: 'number' },
      props:  { isLocked: true },
      global: { directives: { tooltip: {} }, mocks: { t: (key: string) => key } },
    });

    expect(wrapper.findComponent({ name: 'rd-stepper' }).props('disabled')).toBe(true);
  });

  it('gives the stepper its own input element', async() => {
    const wrapper = setup({ type: 'number', value: '1' });

    // The stepper receives the input element on the render after mounting.
    await flushPromises();

    const up = wrapper.find('[data-test="stepper-up"]');

    await up.trigger('pointerdown', { button: 0 });
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('2');
    // Release the press so its repeat timer doesn't outlive the test.
    await up.trigger('pointerup');
  });
});
