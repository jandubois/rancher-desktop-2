import { describe, it, expect, jest } from '@jest/globals';
import { mount } from '@vue/test-utils';

import RdSlider from '@pkg/components/form/RdSlider.vue';
import cleanTooltipDirective from '@pkg/plugins/clean-tooltip-directive';

describe('RdSlider', () => {
  // jsdom doesn't lay out the page, and vue-slider needs a layout to handle a
  // press.  So these tests replace vue-slider with a plain element, which keeps
  // RdSlider's listeners.
  function mountSlider() {
    return mount(RdSlider, {
      props: {
        value: 2, min: 0, max: 10, marks: [0, 10], process: () => [],
      },
      global: {
        plugins:    [cleanTooltipDirective],
        directives: { tooltip: {} },
        stubs:      { VueSlider: { template: '<div />', methods: { blur() {} } } },
      },
      attachTo: document.body,
    });
  }

  function type(input: HTMLInputElement, text: string) {
    input.value = text;
    input.dispatchEvent(new InputEvent('input'));
  }

  it('gives a band a tooltip only when it has a tip', () => {
    const wrapper = mount(RdSlider, {
      props: {
        value:       2,
        min:         0,
        max:         10,
        marks:       [0, 10],
        process:     () => [[50, 80, {}], [80, 100, {}]],
        processTips: ['A tip'],
      },
      global: { plugins: [cleanTooltipDirective], directives: { tooltip: {} } },
    });
    const bands = wrapper.findAll('.vue-slider-process');

    expect(bands).toHaveLength(2);
    expect(bands[0].classes()).toContain('v-popper--has-tooltip');
    expect(bands[1].classes()).not.toContain('v-popper--has-tooltip');
  });

  it('shows the value again after a touch on the rail drops a typed value', () => {
    jest.useFakeTimers();
    const wrapper = mountSlider();
    const input = wrapper.find('input').element;

    try {
      input.focus();
      type(input, '6');
      wrapper.find('.rd-slider-rail').trigger('touchstart');
      jest.advanceTimersByTime(1000);
      expect(input.value).toBe('2');
      expect(wrapper.emitted('change')).toBeUndefined();
    } finally {
      wrapper.unmount();
      jest.useRealTimers();
    }
  });

  it('drops a typed value when the value changes from outside', async() => {
    jest.useFakeTimers();
    const wrapper = mountSlider();
    const input = wrapper.find('input').element;

    try {
      type(input, '6');
      await wrapper.setProps({ value: 4 });
      jest.advanceTimersByTime(1000);
      expect(wrapper.emitted('change')).toBeUndefined();
    } finally {
      wrapper.unmount();
      jest.useRealTimers();
    }
  });
});
