import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {foldedRanges, unfoldEffect} from '@codemirror/language';
import {EditorView} from '@codemirror/view';
import {JSDOM} from 'jsdom';
import {setupExecutionPanel} from '../src/execution-panel.js';
import {setupGeneratedProgram} from '../src/generated-program.js';
import {setLanguage, translatePage} from '../src/i18n/index.js';
import {setupMessagesPanel} from '../src/messages-panel.js';
import {setupWorkspacePanels} from '../src/workspace-panels.js';
import {loadWorkspacePreferences, saveWorkspacePreferences} from '../src/workspace-preferences.js';

const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');

function openWorkspace(t) {
  const {window} = new JSDOM(html, {url: 'http://localhost', pretendToBeVisual: true});
  const globals = {window, document: window.document, MutationObserver: window.MutationObserver};
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  t.mock.getter(globalThis, 'navigator', () => window.navigator);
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

const idleStatus = {
  execution_state: 'IDLE', pico_link: 'ok', robot_connected: true,
  safety_latch: null, control_pending: false, control_error: null, run: null,
};
const replyWithStatus = snapshot => ({ok: true, json: async () => snapshot});
const flushRequests = () => new Promise(resolve => setImmediate(resolve));

test('execution panel distinguishes live status, retained status and verified recovery', async (t) => {
  const get = openWorkspace(t);
  t.mock.timers.enable({apis: ['setTimeout']});
  const run = {
    run_id: 'current', program_id: 'program', elapsed_ms: 5050, events: [],
    robot_execution: {execution_id: 7, state: 'running'},
  };
  let fetchStatus = () => replyWithStatus({...idleStatus, execution_state: 'RUNNING', run});
  t.mock.method(globalThis, 'fetch', async () => fetchStatus());
  const {setProgram} = setupExecutionPanel(setupMessagesPanel(), () => {});
  const text = id => get(id).textContent;
  assert.equal(text('run-elapsed'), 'Unknown');
  await flushRequests();
  assert.equal(text('zero-connection'), 'Connected');
  assert.equal(text('pico-link'), 'Connected');
  assert.equal(text('run-state'), 'Running');
  assert.equal(text('robot-execution'), '7 · Running');
  assert.equal(text('run-elapsed'), '00:05');
  assert.equal(text('safety-latch'), 'Clear');
  assert.equal(get('stop-program').disabled, false);

  let replyToOldPoll;
  fetchStatus = () => new Promise(resolve => { replyToOldPoll = resolve; });
  t.mock.timers.tick(1000);
  window.dispatchEvent(new window.Event('offline'));
  window.dispatchEvent(new window.Event('online'));
  replyToOldPoll(replyWithStatus(idleStatus));
  await flushRequests();
  assert.equal(text('zero-connection'), 'Disconnected');
  assert.equal(text('pico-link'), 'Unknown');
  assert.equal(text('run-freshness'), 'Showing last known run details');
  assert.equal(text('run-elapsed'), '00:05');
  assert.equal(text('robot-execution'), '7 · Running');
  assert.equal(get('stop-program').disabled, true);

  const fault = {
    ...idleStatus, execution_state: 'FAULT', pico_link: 'unreachable', robot_connected: false,
    safety_latch: 'COMM_TIMEOUT', control_error: {code: 'COMM_TIMEOUT', message: 'Watchdog timed out'}, run,
  };
  fetchStatus = () => replyWithStatus(fault);
  t.mock.timers.tick(0);
  await flushRequests();
  assert.equal(text('zero-connection'), 'Connected');
  assert.equal(text('pico-link'), 'Unreachable');
  assert.equal(text('run-freshness'), '');
  assert.equal(text('robot-execution'), '7 · Unknown');
  assert.equal(text('safety-latch'), 'Communication timeout (last known)');
  assert.match(text('run-failure'), /Latest error.*watchdog timed out/);
  assert.equal(get('reset-execution').disabled, true);

  fetchStatus = () => replyWithStatus({...fault, pico_link: 'ok', robot_connected: true});
  t.mock.timers.tick(1000);
  await flushRequests();
  assert.equal(text('pico-link'), 'Connected');
  assert.equal(text('safety-latch'), 'Communication timeout');
  assert.equal(text('run-reset-required'), 'Reset required before another run.');
  assert.equal(get('reset-execution').disabled, false);

  setLanguage('sv');
  t.after(() => setLanguage('en'));
  translatePage();
  setProgram({});
  assert.equal(text('safety-latch'), 'Kommunikationsavbrott');
  assert.equal(text('run-reset-required'), 'Återställning krävs innan en ny körning.');
  fetchStatus = () => replyWithStatus({...idleStatus, run: {...run, elapsed_ms: 5050}});
  t.mock.timers.tick(1000);
  await flushRequests();
  assert.equal(text('safety-latch'), 'Ingen aktiv spärr');
  assert.equal(text('run-reset-required'), '');
  assert.equal(text('run-failure'), '');
  assert.equal(text('run-elapsed'), '00:05');
  assert.equal(get('run-program').disabled, false);
});

test('Focus Mode emergency stop takes priority over an outstanding status poll', async (t) => {
  const get = openWorkspace(t);
  t.mock.timers.enable({apis: ['setTimeout']});
  setupWorkspacePanels({preset: 'beginner', visiblePanels: ['run-drawer']}, () => {});
  let replyToPoll;
  const estop = {...idleStatus, execution_state: 'ESTOP', safety_latch: 'ESTOP_ACTIVE'};
  const fetch = t.mock.method(globalThis, 'fetch', async path =>
    path === '/api/runs/current' ? new Promise(resolve => { replyToPoll = resolve; }) : replyWithStatus(estop));
  setupExecutionPanel(setupMessagesPanel(), () => {});
  get('focus-mode').click();
  assert.equal(get('run-drawer').hidden, true);
  assert.equal(get('emergency-stop').disabled, false);
  get('emergency-stop').click();
  assert.equal(fetch.mock.calls[1].arguments[0], '/api/execution/estop');
  await flushRequests();
  replyToPoll(replyWithStatus(idleStatus));
  await flushRequests();
  get('focus-mode').click();
  assert.equal(get('run-drawer').hidden, false);
  assert.equal(get('run-state').textContent, 'Emergency stop active');
  assert.equal(get('safety-latch').textContent, 'Emergency stop');
  assert.equal(get('run-program').disabled, true);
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
