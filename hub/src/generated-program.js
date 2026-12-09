import {json, jsonLanguage} from '@codemirror/lang-json';
import {
  defaultHighlightStyle, foldEffect, foldGutter, foldInside, syntaxHighlighting, unfoldAll,
} from '@codemirror/language';
import {EditorState} from '@codemirror/state';
import {EditorView, lineNumbers} from '@codemirror/view';

function collapseJson(view) {
  const {doc} = view.state;
  const effects = [];
  // Parse the full document so folds also cover nested and off-screen sections.
  jsonLanguage.parser.parse(doc.toString()).iterate({
    enter(ref) {
      if (ref.name !== 'Object' && ref.name !== 'Array') return;
      const range = foldInside(ref.node);
      if (range && doc.lineAt(range.from).number < doc.lineAt(range.to).number) {
        effects.push(foldEffect.of(range));
      }
    },
  });
  if (effects.length) view.dispatch({effects});
}

async function copyText(text) {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // The local editor can also be served over plain HTTP.
  }

  const previousFocus = document.activeElement;
  const input = document.createElement('textarea');
  input.value = text;
  input.readOnly = true;
  input.style.cssText = 'position:fixed;inset:0 auto auto 0;opacity:0';
  document.body.append(input);
  try {
    input.select();
    return Boolean(document.execCommand?.('copy'));
  } catch {
    return false;
  } finally {
    input.remove();
    previousFocus?.focus({preventScroll: true});
  }
}

export function setupGeneratedProgram() {
  const output = document.getElementById('program-output');
  const copy = document.getElementById('copy-program');
  const expand = document.getElementById('expand-program');
  const collapse = document.getElementById('collapse-program');
  const status = document.getElementById('copy-status');
  const editor = new EditorView({
    parent: output,
    extensions: [
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      EditorView.contentAttributes.of({tabindex: '0', 'aria-label': 'Generated program JSON'}),
      lineNumbers(),
      json(),
      foldGutter(),
      syntaxHighlighting(defaultHighlightStyle),
    ],
  });
  let current = '';

  copy.addEventListener('click', async () => {
    status.textContent = await copyText(current) ? 'JSON copied.' : 'Could not copy JSON.';
  });
  expand.addEventListener('click', () => unfoldAll(editor));
  collapse.addEventListener('click', () => collapseJson(editor));

  return (text) => {
    if (text === current) return;
    current = text;
    output.hidden = !text;
    copy.disabled = expand.disabled = collapse.disabled = !text;
    status.textContent = '';
    editor.dispatch({changes: {from: 0, to: editor.state.doc.length, insert: text}});
    if (text) editor.requestMeasure();
  };
}
