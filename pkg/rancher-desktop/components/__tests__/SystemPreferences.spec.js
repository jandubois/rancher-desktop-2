import { jest } from '@jest/globals';
import { mount } from '@vue/test-utils';
import deepmerge from 'deepmerge';

import SystemPreferences from '../SystemPreferences.vue';

function createWrappedPage(props) {
  return mount(SystemPreferences, {
    props,
    global: {
      directives: {
        'clean-tooltip': {},
        tooltip:         {},
      },
      mocks: {
        t: (key, args) => args ? `${ key } ${ JSON.stringify(args) }` : key,
      },
    },
  });
}

const baseProps = {
  memoryInGB:         4,
  numberCPUs:         5,
  availMemoryInGB:    8,
  availNumCPUs:       6,
  minMemoryInGB:      2,
  minNumCPUs:         1,
  reservedMemoryInGB: 3,
  reservedNumCPUs:    1,
};

describe('SystemPreferences.vue', () => {
  it('accepts valid data', async() => {
    const wrapper = createWrappedPage(baseProps);

    expect(wrapper.props().memoryInGB).toBe(4);
    expect(wrapper.props().numberCPUs).toBe(5);
    expect(wrapper.props().availMemoryInGB).toBe(8);
    expect(wrapper.props().availNumCPUs).toBe(6);

    const slider1 = wrapper.find('#memoryInGBWrapper div.vue-slider.vue-slider-disabled');

    expect(slider1.exists()).toBeFalsy();
    const slider2 = wrapper.find('#numCPUWrapper div.vue-slider.vue-slider-disabled');

    expect(slider2.exists()).toBeFalsy();

    const div1 = wrapper.find('#memoryInGBWrapper');
    const span1 = div1.find('div.vue-slider div.vue-slider-dot');

    expect(span1.exists()).toBeTruthy();
    expect(span1.attributes('aria-valuemin')).toEqual('2');
    expect(span1.attributes('aria-valuenow')).toEqual('4');
    expect(span1.attributes('aria-valuemax')).toEqual('8');

    // Check min/max actually works
    await wrapper.setProps({ memoryInGB: 1 });
    expect(span1.attributes('aria-valuenow')).toEqual('2');
    await wrapper.setProps({ memoryInGB: 10 });
    expect(span1.attributes('aria-valuenow')).toEqual('8');

    const div2 = wrapper.find('#numCPUWrapper');
    const span2 = div2.find('div.vue-slider div.vue-slider-dot');

    expect(span2.exists()).toBeTruthy();
    expect(span2.attributes('aria-valuemin')).toEqual('1');
    expect(span2.attributes('aria-valuenow')).toEqual('5');
    expect(span2.attributes('aria-valuemax')).toEqual('6');

    await wrapper.setProps({ numberCPUs: 0 });
    expect(span2.attributes('aria-valuenow')).toEqual('1');
    await wrapper.setProps({ numberCPUs: 10 });
    expect(span2.attributes('aria-valuenow')).toEqual('6');
  });

  describe('handles spin arrows', () => {
    it('updates memory', async() => {
      const wrapper = createWrappedPage(baseProps);

      expect(wrapper.props().memoryInGB).toBe(4);
      const input = wrapper.getComponent('#memoryInGBWrapper').get('input');
      expect(input).toBeTruthy();
      input.element.value = '5';
      await input.trigger('input');
      await input.trigger('change');

      expect(wrapper.emitted()['update:memory']).toEqual([[5]]);
    });
    it('updates cpus', async() => {
      const wrapper = createWrappedPage(baseProps);

      expect(wrapper.props().numberCPUs).toBe(5);
      const input = wrapper.getComponent('#numCPUWrapper').get('input');
      expect(input).toBeTruthy();
      input.element.value = '4';
      await input.trigger('input');
      await input.trigger('change');

      expect(wrapper.emitted()['update:cpu']).toEqual([[4]]);
    });
  });

  it('sets correct defaults and is enabled', () => {
    const minimalProps = deepmerge(baseProps, {});

    delete minimalProps.memoryInGB;
    delete minimalProps.numberCPUs;
    const wrapper = createWrappedPage(minimalProps);

    expect(wrapper.props().memoryInGB).toBe(2);
    expect(wrapper.props().numberCPUs).toBe(2);
    const slider1 = wrapper.find('#memoryInGBWrapper div.vue-slider.vue-slider-disabled');

    expect(slider1.exists()).toBeFalsy();
    const slider2 = wrapper.find('#numCPUWrapper div.vue-slider.vue-slider-disabled');

    expect(slider2.exists()).toBeFalsy();

    const div1 = wrapper.find('#memoryInGBWrapper');
    const span1 = div1.find('div.vue-slider div.vue-slider-dot');

    expect(span1.exists()).toBe(true);
    expect(span1.attributes('aria-valuemin')).toEqual('2');
    expect(span1.attributes('aria-valuenow')).toEqual('2');
    expect(span1.attributes('aria-valuemax')).toEqual('8');

    const div2 = wrapper.find('#numCPUWrapper');
    const span2 = div2.find('div.vue-slider div.vue-slider-dot');

    expect(span2.exists()).toBe(true);
    expect(span2.attributes('aria-valuemin')).toEqual('1');
    expect(span2.attributes('aria-valuenow')).toEqual('2');
    expect(span2.attributes('aria-valuemax')).toEqual('6');
  });

  // Note that k8s.vue should adjust these values so we don't see this
  it('disables widgets when no options are possible', () => {
    const minimalProps = {
      memoryInGB:      4,
      numberCPUs:      1,
      availMemoryInGB: 2,
      availNumCPUs:    1,
    };
    const wrapper = createWrappedPage(minimalProps);
    const slider1 = wrapper.find('#memoryInGBWrapper div.vue-slider.vue-slider-disabled');

    expect(slider1.exists()).toBeTruthy();
    expect(slider1.find('div.vue-slider-rail div.vue-slider-dot.vue-slider-dot-disabled').exists()).toBeTruthy();

    const slider2 = wrapper.find('#numCPUWrapper div.vue-slider.vue-slider-disabled');

    expect(slider2.exists()).toBeTruthy();
    expect(slider2.find('div.vue-slider-rail div.vue-slider-dot.vue-slider-dot-disabled').exists()).toBeTruthy();
  });

  it('marks reserved resources', () => {
    const wrapper = createWrappedPage(baseProps);
    const memory = wrapper.findComponent({ ref: 'memory' });

    // min 2 reserved 3 total 8, so total width = 6, marked section is 50% to 100%
    expect(memory.find('.vue-slider-process').element.style.left).toEqual('50%');
    expect(memory.find('.vue-slider-process').element.style.width).toEqual('50%');
    const cpu = wrapper.findComponent({ ref: 'cpu' });

    // min 1 reserved 1 total 6, so total width = 5, marked section is 80% to 100%
    expect(cpu.find('.vue-slider-process').element.style.left).toEqual('80%');
    expect(cpu.find('.vue-slider-process').element.style.width).toEqual('20%');
  });

  describe('throw on console.error', () => {
    class VueSliderError extends Error {
    }

    let origError;

    beforeAll(() => {
      origError = console.error;
      console.error = (...args) => {
        throw new VueSliderError(...args);
      };
    });
    afterAll(() => {
      console.error = origError;
    });

    const checkForError = (func, expectedMessage) => {
      expect(func).toThrow(new VueSliderError(expectedMessage));
    };

    it('the sliders detect invalid values', async() => {
      const wrapper = createWrappedPage(baseProps);

      const div1 = wrapper.getComponent('#memoryInGBWrapper');
      const slider1 = div1.getComponent({ ref: 'slider' });
      const span1 = slider1.get('div.vue-slider-dot');
      const slider1vm = slider1.vm;

      for (let i = 2; i <= baseProps.availMemoryInGB; i++) {
        await slider1vm.setValue(i);
        expect(span1.attributes('aria-valuenow')).toEqual(i.toString());
        expect(slider1vm.getValue()).toBe(i);
      }
      checkForError(() => {
        slider1vm.setValue(1);
      }, '[VueSlider error]: The "value" must be greater than or equal to the "min".');

      checkForError(() => {
        slider1vm.setValue(baseProps.availMemoryInGB + 1);
      }, '[VueSlider error]: The "value" must be less than or equal to the "max".');

      const div2 = wrapper.getComponent('#numCPUWrapper');
      const slider2 = div2.getComponent({ ref: 'slider' });
      const slider2vm = slider2.vm;
      const span2 = slider2.get('div.vue-slider-dot');

      for (let i = 1; i <= baseProps.availNumCPUs; i++) {
        await slider2vm.setValue(i);
        expect(span2.attributes('aria-valuenow')).toEqual(i.toString());
        expect(slider2vm.getValue()).toBe(i);
      }

      checkForError(() => {
        slider2vm.setValue(0);
      }, '[VueSlider error]: The "value" must be greater than or equal to the "min".');

      checkForError(() => {
        slider2vm.setValue(baseProps.availNumCPUs + 1);
      }, '[VueSlider error]: The "value" must be less than or equal to the "max".');
    });
  });

  it('emits events', async() => {
    const wrapper = createWrappedPage(baseProps);

    const div1 = wrapper.getComponent('#memoryInGBWrapper');
    const slider1 = div1.getComponent({ ref: 'slider' });
    const slider1vm = slider1.vm;

    await slider1vm.setValue(3);
    const updateMemoryEmitter = wrapper.emitted()['update:memory'];

    expect(updateMemoryEmitter).toBeTruthy();
    expect(updateMemoryEmitter.length).toBe(1);
    expect(updateMemoryEmitter[0]).toEqual([3]);
    await slider1vm.setValue(5);
    expect(updateMemoryEmitter.length).toBe(2);
    expect(updateMemoryEmitter[0]).toEqual([3]);
    expect(updateMemoryEmitter[1]).toEqual([5]);

    const div2 = wrapper.getComponent('#numCPUWrapper');
    const slider2 = div2.getComponent({ ref: 'slider' });
    const slider2vm = slider2.vm;

    await slider2vm.setValue(2);
    const updateCPUEmitter = wrapper.emitted()['update:cpu'];

    expect(updateCPUEmitter).toBeTruthy();
    expect(updateCPUEmitter.length).toBe(1);
    expect(updateCPUEmitter[0]).toEqual([2]);
    await slider2vm.setValue(4);
    expect(updateCPUEmitter.length).toBe(2);
    expect(updateCPUEmitter[0]).toEqual([2]);
    expect(updateCPUEmitter[1]).toEqual([4]);
  });

  describe('message lines', () => {
    const message = (wrapper, id) => wrapper.get(`#${ id } + .slider-message`);
    const typeValue = async(wrapper, id, value) => {
      const input = wrapper.getComponent(`#${ id }`).get('input');

      input.element.value = value;
      await input.trigger('input');

      return input;
    };
    // A typed value's error shows only after typing pauses this long.
    const pause = async(wrapper, ms = 800) => {
      jest.advanceTimersByTime(ms);
      await wrapper.vm.$nextTick();
    };

    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('shows the warning on mount when the value is in the reserve', () => {
      const wrapper = createWrappedPage({ ...baseProps, memoryInGB: 6, numberCPUs: 6 });

      expect(message(wrapper, 'memoryInGBWrapper').text()).toBe('systemPreferences.warning.memory');
      expect(message(wrapper, 'numCPUWrapper').text()).toBe('systemPreferences.warning.cpu');
    });

    it('leaves the line empty when the value is below the reserve', () => {
      const wrapper = createWrappedPage({ ...baseProps, memoryInGB: 4, numberCPUs: 4 });

      expect(message(wrapper, 'memoryInGBWrapper').text()).toBe('');
      expect(message(wrapper, 'numCPUWrapper').text()).toBe('');
    });

    it('shows an error for a value above what the host has', async() => {
      const wrapper = createWrappedPage(baseProps);

      await typeValue(wrapper, 'memoryInGBWrapper', '9');
      await typeValue(wrapper, 'numCPUWrapper', '7');
      await pause(wrapper);

      expect(message(wrapper, 'memoryInGBWrapper').text()).toBe('systemPreferences.error.memory.aboveHost {"max":8}');
      expect(message(wrapper, 'numCPUWrapper').text()).toBe('systemPreferences.error.cpu.aboveHost {"max":6}');
      expect(wrapper.emitted('update:memory')).toBeUndefined();
      expect(wrapper.emitted('update:cpu')).toBeUndefined();
    });

    it('shows an error for a value below the minimum', async() => {
      const wrapper = createWrappedPage(baseProps);

      await typeValue(wrapper, 'memoryInGBWrapper', '1');
      await typeValue(wrapper, 'numCPUWrapper', '0');
      await pause(wrapper);

      expect(message(wrapper, 'memoryInGBWrapper').text()).toBe('systemPreferences.error.memory.belowMinimum {"min":2}');
      expect(message(wrapper, 'numCPUWrapper').text()).toBe('systemPreferences.error.cpu.belowMinimum {"min":1}');
    });

    it('clears the error on the next valid value', async() => {
      const wrapper = createWrappedPage(baseProps);

      await typeValue(wrapper, 'memoryInGBWrapper', '9');
      await pause(wrapper);
      expect(message(wrapper, 'memoryInGBWrapper').text()).not.toBe('');
      await typeValue(wrapper, 'memoryInGBWrapper', '3');

      expect(message(wrapper, 'memoryInGBWrapper').text()).toBe('');
      expect(wrapper.emitted('update:memory')).toEqual([[3]]);
    });

    it('clears the error when the input loses focus', async() => {
      const wrapper = createWrappedPage(baseProps);

      const input = await typeValue(wrapper, 'numCPUWrapper', '7');

      await pause(wrapper);
      expect(message(wrapper, 'numCPUWrapper').text()).not.toBe('');
      await input.trigger('blur');

      expect(message(wrapper, 'numCPUWrapper').text()).toBe('');
    });

    it('recomputes the error when the limits change', async() => {
      const wrapper = createWrappedPage(baseProps);

      await typeValue(wrapper, 'memoryInGBWrapper', '12');
      await pause(wrapper);
      await wrapper.setProps({ availMemoryInGB: 10 });

      expect(message(wrapper, 'memoryInGBWrapper').text()).toBe('systemPreferences.error.memory.aboveHost {"max":10}');
      await wrapper.setProps({ availMemoryInGB: 16 });

      expect(message(wrapper, 'memoryInGBWrapper').text()).not.toContain('systemPreferences.error');
    });

    it('shows the error instead of the warning', async() => {
      const wrapper = createWrappedPage({ ...baseProps, memoryInGB: 6 });

      expect(message(wrapper, 'memoryInGBWrapper').text()).toBe('systemPreferences.warning.memory');
      await typeValue(wrapper, 'memoryInGBWrapper', '9');
      await pause(wrapper);

      expect(message(wrapper, 'memoryInGBWrapper').text()).toBe('systemPreferences.error.memory.aboveHost {"max":8}');
    });

    it('shows the error only after typing pauses', async() => {
      const wrapper = createWrappedPage(baseProps);

      await typeValue(wrapper, 'memoryInGBWrapper', '1');
      await pause(wrapper, 700);
      expect(message(wrapper, 'memoryInGBWrapper').text()).toBe('');
      await pause(wrapper, 100);

      expect(message(wrapper, 'memoryInGBWrapper').text()).toBe('systemPreferences.error.memory.belowMinimum {"min":2}');
    });

    it('does not show an error when a valid value is typed before the delay ends', async() => {
      const wrapper = createWrappedPage(baseProps);

      await typeValue(wrapper, 'memoryInGBWrapper', '1');
      await pause(wrapper, 400);
      await typeValue(wrapper, 'memoryInGBWrapper', '6');
      await pause(wrapper);

      expect(message(wrapper, 'memoryInGBWrapper').text()).not.toContain('systemPreferences.error');
      expect(wrapper.emitted('update:memory')).toEqual([[6]]);
    });

    it('does not show an error when the input loses focus before the delay ends', async() => {
      const wrapper = createWrappedPage(baseProps);

      const input = await typeValue(wrapper, 'numCPUWrapper', '7');

      await input.trigger('blur');
      await pause(wrapper);

      expect(message(wrapper, 'numCPUWrapper').text()).toBe('');
    });

    it('does not show an error for memory when the box is emptied before the delay ends', async() => {
      const wrapper = createWrappedPage(baseProps);

      await typeValue(wrapper, 'memoryInGBWrapper', '9');
      await pause(wrapper, 300);
      await typeValue(wrapper, 'memoryInGBWrapper', '');
      await pause(wrapper);

      expect(message(wrapper, 'memoryInGBWrapper').text()).toBe('');
    });

    it('does not show an error for CPUs when the box is emptied before the delay ends', async() => {
      const wrapper = createWrappedPage(baseProps);

      await typeValue(wrapper, 'numCPUWrapper', '0');
      await pause(wrapper, 300);
      await typeValue(wrapper, 'numCPUWrapper', '');
      await pause(wrapper);

      expect(message(wrapper, 'numCPUWrapper').text()).toBe('');
    });

    it('clears the error when the box is emptied', async() => {
      const wrapper = createWrappedPage(baseProps);

      await typeValue(wrapper, 'memoryInGBWrapper', '9');
      await pause(wrapper);
      expect(message(wrapper, 'memoryInGBWrapper').text()).not.toBe('');
      await typeValue(wrapper, 'memoryInGBWrapper', '');

      expect(message(wrapper, 'memoryInGBWrapper').text()).toBe('');
    });

    it('emits neither warning nor error events', async() => {
      const wrapper = createWrappedPage(baseProps);

      await typeValue(wrapper, 'memoryInGBWrapper', '7');
      await typeValue(wrapper, 'memoryInGBWrapper', '9');

      expect(wrapper.emitted('warning')).toBeUndefined();
      expect(wrapper.emitted('error')).toBeUndefined();
    });
  });
});
