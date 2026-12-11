import assert from 'node:assert/strict';
import test from 'node:test';
import * as Blockly from 'blockly';
import {JSDOM} from 'jsdom';
import {
  argumentInput, blocks as functions, callType, definitionType, functionsFlyout, parameterType, syncFunctions,
} from '../src/blocks/functions.js';
import {blocks as hub} from '../src/blocks/hub.js';
import {blocks as tasks} from '../src/blocks/tasks.js';
import {workspaceToHubProgram} from '../src/generators/hub-json.js';
import {applyBlocklyMessages, createWorkspace} from '../src/localized-workspace.js';

applyBlocklyMessages();
Blockly.common.defineBlocks({...hub, ...tasks, ...functions});

function workspaceFor(t) {
  const workspace = new Blockly.Workspace();
  t.after(() => workspace.dispose());
  return workspace;
}

function define(workspace, name, parameters = []) {
  const definition = workspace.newBlock(definitionType);
  definition.setFieldValue(name, 'NAME');
  definition.setParameters(parameters.map((name) => ({id: name, name})));
  return definition;
}

function fromFlyout(workspace, type, functionId, parameterId) {
  const entry = functionsFlyout(workspace).find((item) =>
    item.type === type && item.extraState?.functionId === functionId &&
    item.extraState?.parameterId === parameterId);
  return Blockly.serialization.blocks.append({type, extraState: entry.extraState}, workspace);
}

function connect(owner, input, block) {
  owner.getInput(input).connection.connect(block.outputConnection ?? block.previousConnection);
}

function number(workspace, value) {
  const block = workspace.newBlock('hub_number');
  block.setFieldValue(value, 'VALUE');
  return block;
}

test('generates nested calls and resolves parameter references in Hub and robot steps', (t) => {
  const workspace = workspaceFor(t);
  const outer = define(workspace, 'Outer', ['duration']);
  const inner = define(workspace, 'Inner', ['ms']);
  const invoke = fromFlyout(workspace, callType, outer.id);
  connect(invoke, argumentInput('duration'), number(workspace, 25));

  const nested = fromFlyout(workspace, callType, inner.id);
  connect(outer, 'BODY', nested);
  const expression = workspace.newBlock('hub_arithmetic');
  connect(nested, argumentInput('ms'), expression);
  connect(expression, 'LEFT', fromFlyout(workspace, parameterType, outer.id, 'duration'));
  connect(expression, 'RIGHT', number(workspace, 5));

  const robot = workspace.newBlock('hub_robot');
  const task = workspace.newBlock('robot_task');
  const wait = workspace.newBlock('robot_wait_value');
  connect(inner, 'BODY', robot);
  connect(robot, 'TASKS', task);
  connect(task, 'BODY', wait);
  connect(wait, 'DURATION', fromFlyout(workspace, parameterType, inner.id, 'ms'));

  const program = workspaceToHubProgram(workspace, 'demo');
  assert.deepEqual(program.steps, [{op: 'call', function_id: outer.id, arguments: {duration: 25}}]);
  const byId = new Map(program.functions.map((definition) => [definition.id, definition]));
  assert.deepEqual(byId.get(outer.id).body, [{
    op: 'call', function_id: inner.id,
    arguments: {ms: {operator: 'add', left: {parameter: 'duration'}, right: 5}},
  }]);
  assert.deepEqual(byId.get(inner.id).body[0].program.tasks[0].steps, [
    {op: 'wait', duration_ms: {parameter: 'ms'}},
  ]);
  assert.deepEqual(nested.previousConnection.getCheck(), ['HubStep']);
  assert.deepEqual(task.getInput('BODY').connection.getCheck(), ['RobotStep']);
  const restored = workspaceFor(t);
  Blockly.serialization.workspaces.load(Blockly.serialization.workspaces.save(workspace), restored);
  syncFunctions(restored);
  assert.deepEqual(workspaceToHubProgram(restored, 'demo'), program);
});

test('updates names and input order without moving values to other parameters', (t) => {
  const workspace = workspaceFor(t);
  const definition = define(workspace, 'Original', ['first', 'second']);
  const call = fromFlyout(workspace, callType, definition.id);
  const first = number(workspace, 1);
  const second = number(workspace, 2);
  connect(call, argumentInput('first'), first);
  connect(call, argumentInput('second'), second);
  const block = workspace.newBlock('hub_wait');
  connect(definition, 'BODY', block);
  const reference = fromFlyout(workspace, parameterType, definition.id, 'first');
  connect(block, 'DURATION', reference);

  definition.setFieldValue('Renamed', 'NAME');
  definition.setParameters([{id: 'second', name: 'Other'}, {id: 'first', name: 'Updated'}]);
  syncFunctions(workspace);
  assert.equal(call.getFieldValue('FUNCTION'), 'Renamed');
  assert.deepEqual(call.inputList.slice(1).map((input) => input.name), ['ARG_second', 'ARG_first']);
  assert.equal(call.getInputTargetBlock('ARG_first'), first);
  assert.equal(call.getInputTargetBlock('ARG_second'), second);
  assert.equal(reference.getFieldValue('PARAMETER'), 'Updated');

  definition.setParameters([...definition.parameters, {id: 'third', name: 'Third'}]);
  syncFunctions(workspace);
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /Connect an argument for "Third"/);
  definition.setParameters([{id: 'second', name: 'Other'}]);
  syncFunctions(workspace);
  assert.equal(call.getInput('ARG_first'), null);
  assert.equal(first.getParent(), null);
  first.dispose();
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /inside the function/);
});

test('preserves connected calls when a function is deleted and restored', (t) => {
  const workspace = workspaceFor(t);
  const definition = define(workspace, 'Original', ['amount']);
  const call = fromFlyout(workspace, callType, definition.id);
  const argument = number(workspace, 42);
  connect(call, argumentInput('amount'), argument);
  const saved = Blockly.serialization.blocks.save(definition, {saveIds: true});
  definition.dispose();
  syncFunctions(workspace);
  assert.equal(call.getInputTargetBlock('ARG_amount'), argument);
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /Unknown function/);
  Blockly.serialization.blocks.append(saved, workspace);
  syncFunctions(workspace);
  assert.deepEqual(workspaceToHubProgram(workspace, 'demo').steps, [
    {op: 'call', function_id: saved.id, arguments: {amount: 42}},
  ]);
});

test('gives a duplicated definition and its parameters new IDs and keeps local references', (t) => {
  const workspace = workspaceFor(t);
  const original = define(workspace, 'Original', ['duration']);
  const wait = workspace.newBlock('hub_wait');
  connect(original, 'BODY', wait);
  connect(wait, 'DURATION', fromFlyout(workspace, parameterType, original.id, 'duration'));
  const clone = Blockly.serialization.blocks.append(Blockly.serialization.blocks.save(original), workspace);
  syncFunctions(workspace);
  assert.notEqual(clone.id, original.id);
  assert.notEqual(clone.parameters[0].id, original.parameters[0].id);
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /already in use/);
  clone.setFieldValue('Copy', 'NAME');
  const program = workspaceToHubProgram(workspace, 'demo');
  const copy = program.functions.find(({id}) => id === clone.id);
  assert.deepEqual(copy.body, [{op: 'wait', duration_ms: {parameter: clone.parameters[0].id}}]);
});

test('rejects recursive definitions and parameter references in another function', (t) => {
  const workspace = workspaceFor(t);
  const first = define(workspace, 'First');
  const second = define(workspace, 'Second', ['duration']);
  connect(first, 'BODY', fromFlyout(workspace, callType, second.id));
  connect(first.getInputTargetBlock('BODY'), 'ARG_duration', number(workspace, 2));
  connect(second, 'BODY', fromFlyout(workspace, callType, first.id));
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /Recursive function call/);
  first.getInputTargetBlock('BODY').dispose();
  const wait = workspace.newBlock('hub_wait');
  connect(first, 'BODY', wait);
  connect(wait, 'DURATION', fromFlyout(workspace, parameterType, second.id, 'duration'));
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /inside the function/);
});

test('the rendered Functions flyout follows edits in the parameter mutator', async (t) => {
  const {window} = new JSDOM('<div id="blocks"></div>', {pretendToBeVisual: true, url: 'http://localhost'});
  const globals = ['document', 'HTMLElement', 'Element', 'SVGElement', 'Node', 'DOMParser', 'XMLSerializer'];
  const original = Object.fromEntries([...globals, 'window'].map((name) => [name, globalThis[name]]));
  for (const name of globals) globalThis[name] = window[name];
  globalThis.window = window;
  window.HTMLCanvasElement.prototype.getContext = () => ({measureText: (text) => ({width: text.length * 8})});
  window.SVGElement.prototype.getBBox = () => ({x: 0, y: 0, width: 100, height: 100});
  t.mock.method(globalThis, 'fetch', async () => new Response(new ArrayBuffer(0)));

  const workspace = createWorkspace(document.getElementById('blocks'));
  t.after(() => {
    workspace.dispose();
    window.close();
    Object.assign(globalThis, original);
  });
  const category = workspace.getToolbox().getToolboxItems().find((item) => item.getName() === 'Functions');
  workspace.getToolbox().setSelectedItem(category);
  const definition = workspace.newBlock(definitionType);
  definition.initSvg();
  definition.render();
  definition.setFieldValue('Measure', 'NAME');

  const icon = definition.getIcon(Blockly.icons.MutatorIcon.TYPE);
  await icon.setBubbleVisible(true);
  const mutator = icon.getWorkspace();
  const row = mutator.newBlock('hub_parameter_row');
  row.initSvg();
  row.render();
  const list = mutator.getTopBlocks(false).find(({type}) => type === 'hub_parameter_list');
  connect(list, 'PARAMETERS', row);
  row.setFieldValue('distance', 'NAME');

  const flyout = workspace.getFlyout().getWorkspace();
  const deadline = Date.now() + 1000;
  while (!flyout.getBlocksByType(parameterType, false).length && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(definition.parameters[0]?.name, 'distance');
  const [call] = flyout.getBlocksByType(callType, false);
  assert.equal(call?.getFieldValue('FUNCTION'), 'Measure');
  assert.equal(call?.getFieldValue(argumentInput(definition.parameters[0].id)), 'distance');
  const [parameter] = flyout.getBlocksByType(parameterType, false);
  assert.equal(parameter?.getFieldValue('PARAMETER'), 'distance (Measure)');
  await icon.setBubbleVisible(false);

  const placedCall = fromFlyout(workspace, callType, definition.id);
  const input = argumentInput(definition.parameters[0].id);
  const value = number(workspace, 30);
  value.initSvg();
  placedCall.render();
  connect(placedCall, input, value);
  workspace.clearUndo();
  const removed = new Promise((resolve) => workspace.addChangeListener((event) => {
    if (event.type === Blockly.Events.BLOCK_DELETE && event.blockId === definition.id) resolve();
  }));
  definition.dispose();
  await removed;
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /Unknown function/);
  workspace.undo();
  assert.equal(placedCall.getInputTargetBlock(input), value);
  assert.equal(workspaceToHubProgram(workspace, 'demo').steps[0].function_id, definition.id);
});
