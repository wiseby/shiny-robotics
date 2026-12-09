import assert from 'node:assert/strict';
import test from 'node:test';
import * as Blockly from 'blockly';
import {blocks as hub} from '../src/blocks/hub.js';
import {blocks as motors} from '../src/blocks/motors.js';
import {blocks as tasks} from '../src/blocks/tasks.js';
import {workspaceToHubProgram} from '../src/generators/hub-json.js';
import {getLanguage, init, persistLanguage, setLanguage, t} from '../src/i18n/index.js';
import {languages} from '../src/i18n/languages.js';
import {applyBlocklyMessages} from '../src/localized-workspace.js';

const storageKey = 'shiny-robotics.language';

test('resolves language preferences and tolerates blocked storage', (context) => {
  const values = new Map([[storageKey, 'invalid']]);
  globalThis.window = {
    navigator: {languages: ['de-DE', 'sv-FI', 'en-GB']},
    localStorage: {getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value)},
  };
  context.after(() => {
    delete globalThis.window;
    setLanguage('en');
  });
  init();
  assert.equal(getLanguage(), 'sv');
  assert.equal(setLanguage('de'), false);
  assert.equal(getLanguage(), 'sv');

  setLanguage('en');
  persistLanguage();
  init();
  assert.equal(getLanguage(), 'en');

  Object.defineProperty(window, 'localStorage', {
    get() { throw new Error('Storage disabled'); },
  });
  init();
  assert.equal(getLanguage(), 'sv');
  assert.doesNotThrow(persistLanguage);
  window.navigator.languages = ['de-DE'];
  init();
  assert.equal(getLanguage(), 'en');
});

test('English and Swedish dictionaries have matching keys and placeholders', () => {
  const {strings: en} = languages.get('en');
  const {strings: sv} = languages.get('sv');
  const placeholders = (message) => (message.match(/\{\w+\}|%\d+/g) ?? []).sort();
  assert.deepEqual(Object.keys(sv).sort(), Object.keys(en).sort());
  for (const [group, entries] of Object.entries(en)) {
    assert.deepEqual(Object.keys(sv[group]).sort(), Object.keys(entries).sort(), group);
    for (const [key, message] of Object.entries(entries)) {
      assert.deepEqual(placeholders(sv[group][key]), placeholders(message), `${group}.${key}`);
    }
  }

  const original = sv.workspace.beginner;
  delete sv.workspace.beginner;
  setLanguage('sv');
  try {
    assert.equal(t('workspace.beginner'), en.workspace.beginner);
    assert.equal(t('execution.robotStep', {path: 'tasks[0]'}), 'Steg på roboten tasks[0]');
    assert.equal(t('errors.UNKNOWN_ERROR', {}, 'errors.generic'), sv.errors.generic);
  } finally {
    sv.workspace.beginner = original;
    setLanguage('en');
  }
});

test('translated Blockly workspaces preserve IDs, user data and canonical program JSON', (context) => {
  Blockly.common.defineBlocks({...hub, ...motors, ...tasks});
  const original = new Blockly.Workspace();
  const translated = new Blockly.Workspace();
  context.after(() => {
    original.dispose();
    translated.dispose();
    setLanguage('en');
    applyBlocklyMessages();
  });

  applyBlocklyMessages();
  const robot = original.newBlock('hub_robot');
  const task = original.newBlock('robot_task');
  const motor = original.newBlock('robot_motor_forward');
  robot.getInput('TASKS').connection.connect(task.previousConnection);
  task.getInput('BODY').connection.connect(motor.previousConnection);
  motor.setFieldValue('1', 'MOTOR');
  original.getVariableMap().createVariable('minHastighet');
  const saved = Blockly.serialization.workspaces.save(original);

  setLanguage('sv');
  applyBlocklyMessages();
  Blockly.serialization.workspaces.load(saved, translated);
  assert.match(translated.getBlockById(motor.id).toString(), /framåt/);
  assert.equal(translated.getBlockById(motor.id).getFieldValue('MOTOR'), '1');
  assert.deepEqual(Blockly.serialization.workspaces.save(translated), saved);
  assert.deepEqual(
    workspaceToHubProgram(translated, 'elev-1'), workspaceToHubProgram(original, 'elev-1'),
  );
  assert.equal(Blockly.Msg.VARIABLES_SET, languages.get('sv').blockly.VARIABLES_SET);
});
