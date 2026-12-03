// CodeMirror picks its macOS key bindings when its module loads, so set the
// platform before importing anything that loads CodeMirror.
Object.defineProperty(navigator, 'platform', { value: 'MacIntel' });

const { EditorView } = await import('@codemirror/view');
const { mount } = await import('@vue/test-utils');
const { default: ScriptEditor } = await import('@pkg/components/form/ScriptEditor.vue');

describe('ScriptEditor on macOS', () => {
  test('Ctrl-M stops Tab from inserting spaces', () => {
    const wrapper = mount(ScriptEditor, { props: { modelValue: 'x' }, attachTo: document.body });
    const view = EditorView.findFromDOM(wrapper.find('.cm-editor').element as HTMLElement);

    if (!view) {
      throw new Error('ScriptEditor did not create an EditorView');
    }
    for (const init of [{ key: 'm', keyCode: 77, ctrlKey: true }, { key: 'Tab', keyCode: 9 }]) {
      view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }));
    }

    expect(view.state.doc.toString()).toBe('x');
    wrapper.unmount();
  });
});
