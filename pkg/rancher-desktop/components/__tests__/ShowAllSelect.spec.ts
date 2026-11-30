import { mount } from '@vue/test-utils';

import ShowAllSelect from '@pkg/components/ShowAllSelect.vue';

const curated = ['b', 'd'];
const all = ['a', 'b', 'c', 'd'];

function setup(modelValue = '') {
  return mount(ShowAllSelect, {
    props:  { modelValue, curated, all },
    global: {
      mocks:      { t: (key: string) => key },
      components: { t: {} },
      directives: { tooltip: {}, 'clean-tooltip': {} },
    },
  });
}

function toggleShowAll(wrapper: ReturnType<typeof setup>) {
  return wrapper.find('label.checkbox-container').trigger('click');
}

function options(wrapper: ReturnType<typeof setup>) {
  return wrapper.findAll('option').map(option => option.text());
}

describe('ShowAllSelect', () => {
  it('lists only the curated values while unticked', () => {
    expect(options(setup())).toEqual(curated);
  });

  it('lists every value once ticked', async() => {
    const wrapper = setup();

    await toggleShowAll(wrapper);
    expect(options(wrapper)).toEqual(all);
  });

  it('lists a selected value outside the curated list', () => {
    expect(options(setup('c'))).toEqual(['b', 'c', 'd']);
  });

  it('emits the selected option', async() => {
    const wrapper = setup('b');

    await wrapper.find('select').setValue('d');
    // RdSelect emits on both the input and the change event.
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['d']);
  });

  it('keeps a hidden selected value listed after unticking', async() => {
    const wrapper = setup('a');

    await toggleShowAll(wrapper);
    await toggleShowAll(wrapper);
    expect(options(wrapper)).toEqual(['a', 'b', 'd']);
  });
});
