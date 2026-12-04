import { mount } from '@vue/test-utils';

import ShowAllSelect from '@pkg/components/ShowAllSelect.vue';

const curated = ['b', 'd'];
const all = ['a', 'b', 'c', 'd'];

function setup(modelValue = '', props: Record<string, unknown> = {}) {
  return mount(ShowAllSelect, {
    props:  { modelValue, curated, all, ...props },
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

  it('labels options with optionLabel', () => {
    expect(options(setup('', { optionLabel: (value: string) => `<${ value }>` }))).toEqual(['<b>', '<d>']);
  });

  describe('with groups', () => {
    const groups = [{ label: 'Curated', values: ['b', 'd'] }, { label: 'Others', values: ['a', 'c'] }];

    it('lists the curated values ungrouped while unticked', () => {
      const wrapper = setup('', { groups });

      expect(wrapper.findAll('optgroup')).toHaveLength(0);
      expect(options(wrapper)).toEqual(curated);
    });

    it('lists the groups once ticked', async() => {
      const wrapper = setup('', { groups });

      await toggleShowAll(wrapper);
      expect(wrapper.findAll('optgroup').map(group => ({
        label:  group.attributes('label'),
        values: group.findAll('option').map(option => option.text()),
      }))).toEqual(groups);
    });
  });

  it.each(['disabled', 'isLocked'])('disables the select and the checkbox when %s', async(prop) => {
    const wrapper = setup('', { [prop]: true });

    expect(wrapper.find('select').attributes()).toHaveProperty('disabled');
    await toggleShowAll(wrapper);
    expect(options(wrapper)).toEqual(curated);
  });
});
