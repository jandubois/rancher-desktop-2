import { undo } from '@codemirror/commands';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { mount } from '@vue/test-utils';

import ScriptEditor from '@pkg/components/form/ScriptEditor.vue';

describe('ScriptEditor', () => {
  function mountEditor(props: { modelValue: string, disabled?: boolean, language?: 'shell' | 'yaml' }) {
    const wrapper = mount(ScriptEditor, { props, attachTo: document.body });
    const view = EditorView.findFromDOM(wrapper.find('.cm-editor').element as HTMLElement);

    if (!view) {
      throw new Error('ScriptEditor did not create an EditorView');
    }

    return { wrapper, view };
  }

  test('shows the initial script', () => {
    const { wrapper } = mountEditor({ modelValue: 'echo one\necho two' });

    expect(wrapper.find('.cm-content').text()).toContain('echo one');
    expect(wrapper.find('.cm-content').text()).toContain('echo two');
    wrapper.unmount();
  });

  test('emits the document after an edit', () => {
    const { wrapper, view } = mountEditor({ modelValue: 'echo' });

    view.dispatch({ changes: { from: 4, insert: ' hi' } });

    expect(wrapper.emitted('update:modelValue')).toEqual([['echo hi']]);
    wrapper.unmount();
  });

  test('replaces the document when modelValue changes, without emitting it', async() => {
    const { wrapper, view } = mountEditor({ modelValue: 'old' });

    await wrapper.setProps({ modelValue: 'new' });

    expect(view.state.doc.toString()).toBe('new');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    wrapper.unmount();
  });

  test('leaves a modelValue change out of undo history', async() => {
    const { wrapper, view } = mountEditor({ modelValue: 'old' });

    await wrapper.setProps({ modelValue: 'new' });
    undo(view);

    expect(view.state.doc.toString()).toBe('new');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    wrapper.unmount();
  });

  test('is read-only while disabled and editable once enabled', async() => {
    const { wrapper, view } = mountEditor({ modelValue: 'x', disabled: true });

    expect(view.state.readOnly).toBe(true);
    expect(wrapper.find('.cm-content').attributes('contenteditable')).toBe('false');

    await wrapper.setProps({ disabled: false });

    expect(view.state.readOnly).toBe(false);
    expect(wrapper.find('.cm-content').attributes('contenteditable')).toBe('true');
    wrapper.unmount();
  });

  function pressTab(view: EditorView) {
    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Tab', keyCode: 9, bubbles: true, cancelable: true,
    }));
  }

  // A tab character counts as 4 columns, so '\tx' needs the same 3 spaces as
  // 'x' to reach the next tab stop. Counting the tab as one column would give
  // 2 spaces.
  test.each([
    ['x', 'x   '],
    ['\tx', '\tx   '],
  ])('Tab after %j inserts spaces to the next tab stop', (script, expected) => {
    const { wrapper, view } = mountEditor({ modelValue: script });

    view.dispatch({ selection: EditorSelection.cursor(script.length) });
    pressTab(view);

    expect(view.state.doc.toString()).toBe(expected);
    expect(view.state.selection.main.head).toBe(expected.length);
    wrapper.unmount();
  });

  test('Tab indents each selected line by 4 spaces', () => {
    const { wrapper, view } = mountEditor({ modelValue: 'echo one\necho two' });

    view.dispatch({ selection: EditorSelection.range(0, view.state.doc.length) });
    pressTab(view);

    expect(view.state.doc.toString()).toBe('    echo one\n    echo two');
    wrapper.unmount();
  });

  test('Tab indents by 2 spaces in YAML', () => {
    const { wrapper, view } = mountEditor({ modelValue: 'mounts:\n- location: ~', language: 'yaml' });

    view.dispatch({ selection: EditorSelection.range(8, view.state.doc.length) });
    pressTab(view);

    expect(view.state.doc.toString()).toBe('mounts:\n  - location: ~');
    wrapper.unmount();
  });

  test('Tab leaves a disabled editor unchanged', () => {
    const { wrapper, view } = mountEditor({ modelValue: 'x', disabled: true });

    view.dispatch({ selection: EditorSelection.cursor(1) });
    pressTab(view);

    expect(view.state.doc.toString()).toBe('x');
    wrapper.unmount();
  });
});
