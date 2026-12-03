import { jest } from '@jest/globals';
import { mount } from '@vue/test-utils';

import RdStepper from '@pkg/components/RdStepper.vue';

function setup(attrs: Record<string, string> = {}, disabled = false) {
  const input = document.createElement('input');

  Object.assign(input, { type: 'number', value: '4', min: '0', max: '10', step: '2', ...attrs });
  const events: string[] = [];

  input.addEventListener('input', () => events.push(`input:${ input.value }`));
  input.addEventListener('change', () => events.push(`change:${ input.value }`));
  const wrapper = mount(RdStepper, { props: { input, disabled } });

  return { input, events, wrapper };
}

describe('RdStepper', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('steps up and fires input and change events', async() => {
    const { input, events, wrapper } = setup();

    await wrapper.find('[data-test="stepper-up"]').trigger('pointerdown', { button: 0 });
    expect(input.value).toBe('6');
    expect(events).toEqual(['input:6', 'change:6']);
  });

  it('steps down and fires input and change events', async() => {
    const { input, events, wrapper } = setup();

    await wrapper.find('[data-test="stepper-down"]').trigger('pointerdown', { button: 0 });
    expect(input.value).toBe('2');
    expect(events).toEqual(['input:2', 'change:2']);
  });

  it('does not step or fire events at the maximum', async() => {
    const { input, events, wrapper } = setup({ value: '10' });

    await wrapper.find('[data-test="stepper-up"]').trigger('pointerdown', { button: 0 });
    expect(input.value).toBe('10');
    expect(events).toEqual([]);
  });

  it('does not fire events at the minimum', async() => {
    const { events, wrapper } = setup({ value: '0' });

    await wrapper.find('[data-test="stepper-down"]').trigger('pointerdown', { button: 0 });
    expect(events).toEqual([]);
  });

  it('ignores presses when disabled', async() => {
    const { input, events, wrapper } = setup({}, true);

    await wrapper.find('[data-test="stepper-up"]').trigger('pointerdown', { button: 0 });
    jest.advanceTimersByTime(1000);
    expect(input.value).toBe('4');
    expect(events).toEqual([]);
  });

  it('ignores presses on a read-only field', async() => {
    const { events, wrapper } = setup({ readOnly: true } as any);

    await wrapper.find('[data-test="stepper-up"]').trigger('pointerdown', { button: 0 });
    expect(events).toEqual([]);
  });

  it('repeats after 500 ms, then every 100 ms, until released', async() => {
    const { input, wrapper } = setup({ max: '100', step: '1', value: '0' });
    const up = wrapper.find('[data-test="stepper-up"]');

    await up.trigger('pointerdown', { button: 0 });
    expect(input.value).toBe('1');
    jest.advanceTimersByTime(499);
    expect(input.value).toBe('1');
    jest.advanceTimersByTime(1);
    expect(input.value).toBe('2');
    jest.advanceTimersByTime(99);
    expect(input.value).toBe('2');
    jest.advanceTimersByTime(1);
    expect(input.value).toBe('3');
    jest.advanceTimersByTime(200);
    expect(input.value).toBe('5');
    await up.trigger('pointerup');
    jest.advanceTimersByTime(1000);
    expect(input.value).toBe('5');
  });

  it('repeats at the normal rate after a second press before release', async() => {
    const { input, wrapper } = setup({ max: '100', step: '1', value: '0' });
    const up = wrapper.find('[data-test="stepper-up"]');

    await up.trigger('pointerdown', { button: 0 });
    await up.trigger('pointerdown', { button: 0 });
    await up.trigger('pointerup');
    jest.advanceTimersByTime(1000);
    await up.trigger('pointerdown', { button: 0 });
    jest.advanceTimersByTime(500);
    expect(input.value).toBe('4');
  });

  it('stops repeating once the field is disabled', async() => {
    const { input, wrapper } = setup({ max: '100', step: '1', value: '0' });

    await wrapper.find('[data-test="stepper-up"]').trigger('pointerdown', { button: 0 });
    input.disabled = true;
    jest.advanceTimersByTime(1000);
    expect(input.value).toBe('1');
  });

  it('cancels the pointerdown so the field keeps focus', () => {
    const { wrapper } = setup();
    const event = new Event('pointerdown', { cancelable: true });

    Object.defineProperty(event, 'button', { value: 0 });
    wrapper.find('[data-test="stepper-up"]').element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('ignores buttons other than the primary', async() => {
    const { events, wrapper } = setup();

    await wrapper.find('[data-test="stepper-up"]').trigger('pointerdown', { button: 2 });
    expect(events).toEqual([]);
  });
});
