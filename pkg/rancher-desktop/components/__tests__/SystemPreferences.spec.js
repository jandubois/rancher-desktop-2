import { jest } from '@jest/globals';
import { mount } from '@vue/test-utils';
import deepmerge from 'deepmerge';

import SystemPreferences from '../SystemPreferences.vue';

// Records the bound tooltip on the element, so tests can read it.
const cleanTooltip = {
  mounted(el, { value }) {
    el.dataset.tooltip = value ?? '';
  },
  updated(el, { value }) {
    el.dataset.tooltip = value ?? '';
  },
};

function createWrappedPage(props) {
  return mount(SystemPreferences, {
    props,
    global: {
      directives: {
        'clean-tooltip': cleanTooltip,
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

  function processBands(wrapper, ref) {
    return wrapper.findComponent({ ref }).findAll('.vue-slider-process').map(({ element: { style } }) => [style.left, style.width, style.backgroundColor]);
  }

  function processTips(wrapper, ref) {
    return wrapper.findComponent({ ref }).findAll('.vue-slider-process').map(({ element }) => element.dataset.tooltip);
  }

  it('marks the other VMs left of the host reserve', () => {
    const wrapper = createWrappedPage({
      ...baseProps,
      otherVirtualMachines: { running: { cpus: 0, memoryInGB: 1.5 }, stopped: { cpus: 2, memoryInGB: 3 } },
    });
    const bands = ref => processBands(wrapper, ref);

    // min 2 total 8: reserved 5-8, running 3.5-5, stopped clamped to 2-3.5
    expect(bands('memory')).toEqual([
      ['0%', '25%', 'var(--stopped-vms-color)'],
      ['25%', '25%', 'var(--running-vms-color)'],
      ['50%', '50%', ''],
    ]);
    // min 1 total 6: reserved 5-6, no running, stopped 3-5
    expect(bands('cpu')).toEqual([
      ['40%', '40%', 'var(--stopped-vms-color)'],
      ['80%', '20%', ''],
    ]);
  });

  it('gives each band its tip, in band order', () => {
    const wrapper = createWrappedPage({
      ...baseProps,
      otherVirtualMachines: { running: { cpus: 0, memoryInGB: 1.5 }, stopped: { cpus: 2, memoryInGB: 3 } },
    });

    // The stopped memory band is clamped to 1.5 GB wide; its tip says 3 GB.
    expect(processTips(wrapper, 'memory')).toEqual([
      'systemPreferences.band.stopped.memory {"size":3}',
      'systemPreferences.band.running.memory {"size":1.5}',
      'systemPreferences.band.reserved.memory {"size":3}',
    ]);
    expect(processTips(wrapper, 'cpu')).toEqual([
      'systemPreferences.band.stopped.cpu {"size":2}',
      'systemPreferences.band.reserved.cpu {"size":1}',
    ]);
  });

  it('drops the tip of a dropped band, and gives a clamped band its real total', () => {
    const wrapper = createWrappedPage({
      ...baseProps,
      availNumCPUs:         1,
      otherVirtualMachines: { running: { cpus: 4, memoryInGB: 10 }, stopped: { cpus: 1, memoryInGB: 2 } },
    });

    // The running band is clamped to 3 GB wide, and the stopped band is dropped.
    expect(processTips(wrapper, 'memory')).toEqual([
      'systemPreferences.band.running.memory {"size":10}',
      'systemPreferences.band.reserved.memory {"size":3}',
    ]);
    expect(processTips(wrapper, 'cpu')).toEqual([]);
  });

  it('clamps the running VMs at the minimum, and doesn\'t draw bands when the minimum equals the total', () => {
    const wrapper = createWrappedPage({
      ...baseProps,
      availNumCPUs:         1,
      otherVirtualMachines: { running: { cpus: 4, memoryInGB: 10 }, stopped: { cpus: 1, memoryInGB: 2 } },
    });

    // min 2 total 8: reserved 5-8, running clamped to 2-5, no room for stopped
    expect(processBands(wrapper, 'memory')).toEqual([
      ['0%', '50%', 'var(--running-vms-color)'],
      ['50%', '50%', ''],
    ]);
    // min 1 total 1
    expect(processBands(wrapper, 'cpu')).toEqual([]);
  });

  it.each([
    ['memory', 4, true],
    ['memory', 3, false],
    ['cpu', 5, true],
    ['cpu', 3, false],
  ])('warning for %s at %p, with the running VMs counted: %p', (key, value, warns) => {
    const wrapper = createWrappedPage({
      ...baseProps,
      memoryInGB:           key === 'memory' ? value : 2,
      numberCPUs:           key === 'cpu' ? value : 2,
      otherVirtualMachines: { running: { cpus: 1, memoryInGB: 1.5 }, stopped: { cpus: 2, memoryInGB: 3 } },
    });
    const id = key === 'memory' ? 'memoryInGBWrapper' : 'numCPUWrapper';

    expect(wrapper.get(`#${ id } + .slider-message`).text()).toBe(warns ? `systemPreferences.warning.${ key }` : '');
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
    // Typing sends an InputEvent; a step from an arrow key or the stepper
    // sends a plain Event.  RdInput renders a second time one tick after it
    // mounts, and that render puts the slider's value back in the box.  So
    // wait for that render before setting the value.
    const setValue = async(wrapper, id, value, event) => {
      const input = wrapper.getComponent(`#${ id }`).get('input');

      await wrapper.vm.$nextTick();
      input.element.value = value;
      input.element.dispatchEvent(event);
      await wrapper.vm.$nextTick();

      return input;
    };
    const typeValue = (wrapper, id, value) => setValue(wrapper, id, value, new window.InputEvent('input', { bubbles: true }));
    const stepValue = (wrapper, id, value) => setValue(wrapper, id, value, new Event('input', { bubbles: true }));
    // RdSlider passes on a typed value only after typing pauses this long.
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
      await pause(wrapper);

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

    it('holds back a typed value until typing pauses', async() => {
      const wrapper = createWrappedPage(baseProps);

      await typeValue(wrapper, 'memoryInGBWrapper', '6');
      await pause(wrapper, 700);
      expect(wrapper.emitted('update:memory')).toBeUndefined();
      await pause(wrapper, 100);

      expect(wrapper.emitted('update:memory')).toEqual([[6]]);
    });

    it('does not take the first digit of a longer typed number', async() => {
      const wrapper = createWrappedPage({ ...baseProps, availMemoryInGB: 16 });

      await typeValue(wrapper, 'memoryInGBWrapper', '3');
      await pause(wrapper, 300);
      await typeValue(wrapper, 'memoryInGBWrapper', '32');
      expect(wrapper.emitted('update:memory')).toBeUndefined();
      await pause(wrapper);

      expect(wrapper.emitted('update:memory')).toBeUndefined();
      expect(message(wrapper, 'memoryInGBWrapper').text()).toBe('systemPreferences.error.memory.aboveHost {"max":16}');
    });

    it('takes a typed value at once when the input loses focus', async() => {
      const wrapper = createWrappedPage(baseProps);

      const input = await typeValue(wrapper, 'memoryInGBWrapper', '6');

      await input.trigger('blur');
      expect(wrapper.emitted('update:memory')).toEqual([[6]]);
      await pause(wrapper);

      expect(wrapper.emitted('update:memory')).toEqual([[6]]);
    });

    it('takes a typed value at once on Enter', async() => {
      const wrapper = createWrappedPage(baseProps);

      const input = await typeValue(wrapper, 'numCPUWrapper', '3');

      await input.trigger('keydown', { key: 'Enter' });
      expect(wrapper.emitted('update:cpu')).toEqual([[3]]);
      await pause(wrapper);

      expect(wrapper.emitted('update:cpu')).toEqual([[3]]);
    });

    it('takes a stepped value at once', async() => {
      const wrapper = createWrappedPage(baseProps);

      await stepValue(wrapper, 'memoryInGBWrapper', '5');

      expect(wrapper.emitted('update:memory')).toEqual([[5]]);
    });

    it('drops a typed value when the rail moves before typing pauses', async() => {
      const wrapper = createWrappedPage(baseProps);

      await typeValue(wrapper, 'memoryInGBWrapper', '6');
      await wrapper.getComponent('#memoryInGBWrapper').getComponent({ ref: 'slider' }).vm.setValue(3);
      await pause(wrapper);

      expect(wrapper.emitted('update:memory')).toEqual([[3]]);
    });

    it('takes a typed value when the slider goes away before typing pauses', async() => {
      // `emitted()` misses events emitted while unmounting, so pass a listener
      // instead.
      const updateMemory = jest.fn();
      const wrapper = createWrappedPage({ ...baseProps, 'onUpdate:memory': updateMemory });

      await typeValue(wrapper, 'memoryInGBWrapper', '6');
      wrapper.unmount();

      expect(updateMemory.mock.calls).toEqual([[6]]);
    });

    it('drops a typed value when the rail is pressed at the knob', async() => {
      const wrapper = createWrappedPage(baseProps);
      const rail = wrapper.get('#memoryInGBWrapper .vue-slider-rail');

      // vue-slider finds the pressed value from the rail's width, but jsdom
      // doesn't lay out the page and reports a width of 0.  On a 600px rail
      // over 2 to 8 GB, the knob at 4 GB is at 200px.  So this press doesn't
      // move the knob, and vue-slider doesn't emit `change`.
      Object.defineProperty(rail.element, 'offsetWidth', { value: 600 });
      const input = await typeValue(wrapper, 'memoryInGBWrapper', '6');

      rail.element.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, clientX: 200 }));
      await wrapper.vm.$nextTick();
      await input.trigger('blur');
      await pause(wrapper);

      expect(wrapper.emitted('update:memory')).toBeUndefined();
    });

    it('leaves the arrow keys to the box after a press on the rail', async() => {
      const wrapper = createWrappedPage(baseProps);
      const rail = wrapper.get('#memoryInGBWrapper .vue-slider-rail');
      const input = wrapper.getComponent('#memoryInGBWrapper').get('input');

      // Press the rail at the knob, as the test above does, so that the press
      // doesn't emit `change`.  After the press, vue-slider takes the arrow
      // keys.
      Object.defineProperty(rail.element, 'offsetWidth', { value: 600 });
      for (const type of ['mousedown', 'mouseup', 'click']) {
        rail.element.dispatchEvent(new window.MouseEvent(type, { bubbles: true, clientX: 200 }));
      }
      await pause(wrapper, 0);
      await input.trigger('focus');
      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', keyCode: 38, bubbles: true }));
      await wrapper.vm.$nextTick();

      expect(wrapper.emitted('update:memory')).toBeUndefined();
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
