import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {foldedRanges, unfoldEffect} from '@codemirror/language';
import {EditorView} from '@codemirror/view';
import {JSDOM} from 'jsdom';
import {setupGeneratedProgram} from '../src/generated-program.js';
import {setupMessagesPanel} from '../src/messages-panel.js';
import {setupWorkspacePanels} from '../src/workspace-panels.js';
import {loadWorkspacePreferences, saveWorkspacePreferences} from '../src/workspace-preferences.js';

const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');

function openWorkspace(t) {
  const {window} = new JSDOM(html, {url: 'http://localhost', pretendToBeVisual: true});
  const globals = {window, document: window.document, MutationObserver: window.MutationObserver};
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  t.after(() => {
    window.close();
    Object.assign(globalThis, previous);
  });
  return id => window.document.getElementById(id);
}

test('focus mode restores a saved custom layout without changing preferences', (t) => {
  const get = openWorkspace(t);
  saveWorkspacePreferences({
    preset: 'custom',
    visiblePanels: ['messages-panel', 'generated-panel'],
    messagesHeight: 160,
  });
  const preferences = loadWorkspacePreferences();
  setupWorkspacePanels(preferences, () => assert.fail('Focus mode should not save preferences'));
  const visible = () => ['run-drawer', 'messages-panel', 'generated-panel'].filter(id => !get(id).hidden);
  const workspace = get('blocklyDiv');
  assert.deepEqual(visible(), preferences.visiblePanels);
  get('focus-mode').click();
  assert.deepEqual(visible(), []);
  assert.equal(get("emergency-stop").closest("header").hidden, false);
  assert.equal(get("emergency-stop").disabled, false);
  window.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Escape', cancelable: true}));
  assert.deepEqual(visible(), preferences.visiblePanels);
  assert.equal(get('blocklyDiv'), workspace);
  assert.deepEqual(loadWorkspacePreferences(), preferences);
});

test('clearing messages does not replay events on the next poll', (t) => {
  const get = openWorkspace(t);
  const {update} = setupMessagesPanel();
  const accepted = {seq: 1, kind: 'accepted', message: 'Program accepted', timestamp: '2026-12-09T08:00:00Z'};
  update({run_id: 'first', events: [accepted]});
  assert.equal(get('run-events').querySelector('time').dateTime, accepted.timestamp);
  get('clear-messages').click();
  update({run_id: 'first', events: [accepted, {seq: 2, kind: 'failed', message: 'Run failed'}]});
  assert.equal(get('run-events').children.length, 1);
  assert.equal(get('run-events').firstElementChild.dataset.level, 'error');
  update({run_id: 'second', events: [accepted]});
  assert.equal(get('run-events').children.length, 2);
});

test('opening a collapsed JSON parent leaves its nested sections folded', (t) => {
  const get = openWorkspace(t);
  const {show} = setupGeneratedProgram();
  const editor = EditorView.findFromDOM(get('program-output').querySelector('.cm-editor'));
  try {
    const json = JSON.stringify({steps: [{op: 'wait', duration_ms: 1000}]}, null, 2);
    show(json);
    get('collapse-program').click();
    const ranges = [];
    foldedRanges(editor.state).between(0, json.length, (from, to) => { ranges.push({from, to}); });
    assert.equal(ranges.length, 3);
    editor.dispatch({effects: unfoldEffect.of(ranges[0])});
    assert.equal(foldedRanges(editor.state).size, 2);
    get('expand-program').click();
    assert.equal(foldedRanges(editor.state).size, 0);
    assert.equal(editor.state.doc.toString(), json);
  } finally {
    editor.destroy();
  }
});
