import assert from 'node:assert/strict';
import test from 'node:test';
import * as Blockly from 'blockly';
import {JSDOM} from 'jsdom';
import {
  argumentInput, blocks as functions, callType, definitionType, functionsFlyout, parameterType, syncFunctions,
  robotCallType, robotDefinitionType, robotLocalGetType, robotLocalSetType,
} from '../src/blocks/functions.js';
import {blocks as hub} from '../src/blocks/hub.js';
import {blocks as motors} from '../src/blocks/motors.js';
import {blocks as control} from '../src/blocks/control.js';
import {blocks as tasks} from '../src/blocks/tasks.js';
import {workspaceToHubProgram} from '../src/generators/hub-json.js';
import {init, persistLanguage, setLanguage} from '../src/i18n/index.js';
import {applyBlocklyMessages, createWorkspace, restoreWorkspace, snapshotWorkspace} from '../src/localized-workspace.js';
import {load, save} from '../src/serialization.js';

applyBlocklyMessages();
Blockly.common.defineBlocks({...hub, ...tasks, ...motors, ...control, ...functions});

function workspaceFor(t) {
  const workspace = new Blockly.Workspace();
  t.after(() => workspace.dispose());
  return workspace;
}

function define(workspace, name, parameters = [], type = definitionType) {
  const definition = workspace.newBlock(type);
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

function local(workspace, type, name, value) {
  const block = workspace.newBlock(type);
  block.setFieldValue(name, 'NAME');
  if (value) connect(block, 'VALUE', value);
  return block;
}

function stack(owner, input, ...blocks) {
  connect(owner, input, blocks[0]);
  for (let index = 1; index < blocks.length; index++) {
    blocks[index - 1].nextConnection.connect(blocks[index].previousConnection);
  }
}

test('robot function locals can be reassigned without changing earlier motor steps or other calls', (t) => {
  const workspace = workspaceFor(t);
  const ramp = define(workspace, 'Slowly increase speed', ['start'], robotDefinitionType);
  const start = local(workspace, robotLocalSetType, 'speed',
    fromFlyout(workspace, parameterType, ramp.id, 'start'));
  const add = workspace.newBlock('hub_arithmetic');
  connect(add, 'LEFT', local(workspace, robotLocalGetType, 'speed'));
  connect(add, 'RIGHT', number(workspace, 10));
  const increment = local(workspace, robotLocalSetType, 'speed', add);
  const speedStep = () => {
    const speed = workspace.newBlock('robot_motor_set_speed_value');
    connect(speed, 'MOTOR', number(workspace, 0));
    connect(speed, 'SPEED', local(workspace, robotLocalGetType, 'speed'));
    return speed;
  };
  stack(ramp, 'BODY', start, speedStep(), increment, speedStep());
  const container = workspace.newBlock('hub_robot');
  const task = workspace.newBlock('robot_task');
  connect(container, 'TASKS', task);
  const first = fromFlyout(workspace, robotCallType, ramp.id);
  const second = fromFlyout(workspace, robotCallType, ramp.id);
  stack(task, 'BODY', first, second);
  connect(first, 'ARG_start', number(workspace, 20));
  connect(second, 'ARG_start', number(workspace, 40));

  const program = workspaceToHubProgram(workspace, 'ramp');
  assert.deepEqual(program.steps[0].program.tasks[0].steps, [20, 40].flatMap((base) => [
    {op: 'motor.set_speed', motor: 0, speed: base},
    {op: 'motor.set_speed', motor: 0, speed: {operator: 'add', left: base, right: 10}},
  ]));
  const restored = workspaceFor(t);
  Blockly.serialization.workspaces.load(Blockly.serialization.workspaces.save(workspace), restored);
  syncFunctions(restored);
  assert.deepEqual(workspaceToHubProgram(restored, 'ramp'), program);
});

test('parallel branches and nested robot calls isolate local assignments', (t) => {
  const workspace = workspaceFor(t);
  const outer = define(workspace, 'Outer', [], robotDefinitionType);
  const inner = define(workspace, 'Inner', [], robotDefinitionType);
  const setTime = (value) => local(workspace, robotLocalSetType, 'time', number(workspace, value));
  const waitOnTime = () => {
    const wait = workspace.newBlock('robot_wait_value');
    connect(wait, 'DURATION', local(workspace, robotLocalGetType, 'time'));
    return wait;
  };
  stack(inner, 'BODY', setTime(1), waitOnTime());
  const parallel = workspace.newBlock('robot_parallel');
  stack(parallel, 'BRANCH_A', setTime(3), waitOnTime());
  connect(parallel, 'BRANCH_B', waitOnTime());
  stack(outer, 'BODY', setTime(2), fromFlyout(workspace, robotCallType, inner.id), parallel, waitOnTime());
  const container = workspace.newBlock('hub_robot');
  const task = workspace.newBlock('robot_task');
  connect(container, 'TASKS', task);
  connect(task, 'BODY', fromFlyout(workspace, robotCallType, outer.id));

  const wait = (ms) => ({op: 'wait', duration_ms: ms});
  assert.deepEqual(workspaceToHubProgram(workspace, 'branch').steps[0].program.tasks[0].steps, [
    wait(1), {op: 'parallel', branches: [{steps: [wait(3)]}, {steps: [wait(2)]}]}, wait(2),
  ]);
});

test('rejects locals outside robot functions and reads before assignment', (t) => {
  const workspace = workspaceFor(t);
  const definition = define(workspace, 'Pause', [], robotDefinitionType);
  const wait = workspace.newBlock('robot_wait_value');
  connect(definition, 'BODY', wait);
  connect(wait, 'DURATION', local(workspace, robotLocalGetType, 'duration'));
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /Set local variable "duration" before reading it/);
  wait.dispose();
  connect(definition, 'BODY', local(workspace, robotLocalSetType, ' ', number(workspace, 1)));
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /Enter a local variable name/);
  definition.dispose();
  const container = workspace.newBlock('hub_robot');
  const task = workspace.newBlock('robot_task');
  connect(container, 'TASKS', task);
  connect(task, 'BODY', local(workspace, robotLocalSetType, 'duration', number(workspace, 1)));
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /belong inside a robot function/);
});

test('robot tasks call robot functions with inline motor steps and separate argument values', (t) => {
  const workspace = workspaceFor(t);
  const turn = define(workspace, 'Turn right', ['duration'], robotDefinitionType);
  const move = define(workspace, 'Drive motor', ['time'], robotDefinitionType);
  const nested = fromFlyout(workspace, robotCallType, move.id);
  connect(turn, 'BODY', nested);
  connect(nested, 'ARG_time', fromFlyout(workspace, parameterType, turn.id, 'duration'));
  const forward = workspace.newBlock('robot_motor_forward');
  const wait = workspace.newBlock('robot_wait_value');
  const stop = workspace.newBlock('robot_motor_stop');
  connect(move, 'BODY', forward);
  forward.nextConnection.connect(wait.previousConnection);
  wait.nextConnection.connect(stop.previousConnection);
  connect(wait, 'DURATION', fromFlyout(workspace, parameterType, move.id, 'time'));

  const container = workspace.newBlock('hub_robot');
  const task = workspace.newBlock('robot_task');
  connect(container, 'TASKS', task);
  const turnA = fromFlyout(workspace, robotCallType, turn.id);
  const turnB = fromFlyout(workspace, robotCallType, turn.id);
  connect(task, 'BODY', turnA);
  turnA.nextConnection.connect(turnB.previousConnection);
  connect(turnA, 'ARG_duration', number(workspace, 500));
  connect(turnB, 'ARG_duration', number(workspace, 250));

  assert.deepEqual(turnA.previousConnection.getCheck(), ['RobotStep']);
  assert.deepEqual(turn.getInput('BODY').connection.getCheck(), ['RobotStep']);
  const program = workspaceToHubProgram(workspace, 'turn');
  assert.equal(Object.hasOwn(program, 'functions'), false);
  assert.deepEqual(program.steps[0].program.tasks[0].steps, [500, 250].flatMap((duration_ms) => [
    {op: 'motor.forward', motor: 0}, {op: 'wait', duration_ms}, {op: 'motor.stop', motor: 0},
  ]));
  const restored = workspaceFor(t);
  Blockly.serialization.workspaces.load(Blockly.serialization.workspaces.save(workspace), restored);
  syncFunctions(restored);
  assert.equal(restored.getBlockById(turnA.id).getInputTargetBlock('ARG_duration').id,
    turnA.getInputTargetBlock('ARG_duration').id);
  assert.deepEqual(workspaceToHubProgram(restored, 'turn'), program);
});

test('robot functions can use a Hub function parameter supplied by a robot task', (t) => {
  const workspace = workspaceFor(t);
  const outer = define(workspace, 'Hub sequence', ['delay']);
  const robot = define(workspace, 'Pico delay', ['duration'], robotDefinitionType);
  const wait = workspace.newBlock('robot_wait_value');
  connect(robot, 'BODY', wait);
  connect(wait, 'DURATION', fromFlyout(workspace, parameterType, robot.id, 'duration'));
  const container = workspace.newBlock('hub_robot');
  const task = workspace.newBlock('robot_task');
  connect(outer, 'BODY', container);
  connect(container, 'TASKS', task);
  const robotCall = fromFlyout(workspace, robotCallType, robot.id);
  connect(task, 'BODY', robotCall);
  connect(robotCall, 'ARG_duration', fromFlyout(workspace, parameterType, outer.id, 'delay'));
  const hubCall = fromFlyout(workspace, callType, outer.id);
  connect(hubCall, 'ARG_delay', number(workspace, 10));
  const program = workspaceToHubProgram(workspace, 'delays');
  assert.equal(program.functions.length, 1);
  assert.deepEqual(program.functions[0].body[0].program.tasks[0].steps, [
    {op: 'wait', duration_ms: {parameter: 'delay'}},
  ]);
});

test('robot function validation rejects recursion, missing arguments and parallel nesting', (t) => {
  const workspace = workspaceFor(t);
  const first = define(workspace, 'First robot function', [], robotDefinitionType);
  const second = define(workspace, 'Second robot function', ['duration'], robotDefinitionType);
  const call = fromFlyout(workspace, robotCallType, second.id);
  connect(first, 'BODY', call);
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /Connect an argument for "duration"/);
  connect(call, 'ARG_duration', number(workspace, 5));
  const cycle = fromFlyout(workspace, robotCallType, first.id);
  connect(second, 'BODY', cycle);
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /Recursive function call/);
  cycle.dispose();
  const parallel = workspace.newBlock('robot_parallel');
  const inner = workspace.newBlock('robot_parallel');
  first.getInput('BODY').connection.disconnect();
  connect(first, 'BODY', parallel);
  connect(parallel, 'BRANCH_A', call);
  connect(second, 'BODY', inner);
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /parallel/i);
});

test('limits robot expansion even when repeated calls have empty bodies', (t) => {
  const workspace = workspaceFor(t);
  let target = define(workspace, 'Empty', [], robotDefinitionType);
  for (let index = 0; index < 15; index++) {
    const definition = define(workspace, `Double ${index}`, [], robotDefinitionType);
    const first = fromFlyout(workspace, robotCallType, target.id);
    connect(definition, 'BODY', first);
    first.nextConnection.connect(fromFlyout(workspace, robotCallType, target.id).previousConnection);
    target = definition;
  }
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /expand to too many/);
});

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
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /no longer defined/);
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

function renderedWorkspace(t) {
  const {window} = new JSDOM('<div id="blocks"></div>', {pretendToBeVisual: true, url: 'http://localhost'});
  const globals = ['document', 'HTMLElement', 'Element', 'SVGElement', 'Node', 'DOMParser', 'XMLSerializer'];
  const original = Object.fromEntries([...globals, 'window'].map((name) => [name, globalThis[name]]));
  for (const name of globals) globalThis[name] = window[name];
  globalThis.window = window;
  window.HTMLCanvasElement.prototype.getContext = () => ({measureText: (text) => ({width: text.length * 8})});
  window.SVGElement.prototype.getBBox = () => ({x: 0, y: 0, width: 100, height: 100});
  t.mock.method(globalThis, 'fetch', async () => new Response(new ArrayBuffer(0)));

  const container = document.getElementById('blocks');
  let workspace;
  t.after(() => {
    workspace?.dispose();
    window.close();
    Object.assign(globalThis, original);
    setLanguage('en');
    applyBlocklyMessages();
  });
  return {
    open(language, snapshot) {
      workspace?.dispose();
      workspace = undefined;
      if (language === undefined) init();
      else setLanguage(language);
      workspace = snapshot ? restoreWorkspace(container, language, snapshot) : createWorkspace(container);
      return workspace;
    },
  };
}

test('workspace navigation stays enabled after a language switch', (t) => {
  const editor = renderedWorkspace(t);
  const initial = editor.open('en');
  const restored = editor.open('sv', snapshotWorkspace(initial));
  assert.deepEqual(restored.options.moveOptions, {scrollbars: true, drag: true, wheel: true});
  assert.equal(restored.options.zoomOptions.controls, true);
  assert.equal(restored.options.zoomOptions.wheel, true);
  assert.equal(restored.options.zoomOptions.pinch, true);
});

test('the rendered Functions flyout follows edits in the parameter mutator', async (t) => {
  const workspace = renderedWorkspace(t).open();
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

test('reload and language switching preserve generated functions, values and display names', (t) => {
  const fixture = renderedWorkspace(t);
  const workspace = fixture.open();
  const outer = define(workspace, 'Mät avstånd', ['längd', 'tid']);
  const inner = define(workspace, 'Pause', ['duration']);
  const invoke = fromFlyout(workspace, callType, outer.id);
  const nested = fromFlyout(workspace, callType, inner.id);
  const value = number(workspace, 25);
  const context = fromFlyout(workspace, parameterType, outer.id, 'tid');
  connect(invoke, 'ARG_längd', number(workspace, 8));
  connect(invoke, 'ARG_tid', value);
  connect(outer, 'BODY', nested);
  connect(nested, 'ARG_duration', context);
  outer.setParameters([{id: 'tid', name: 'sekunder'}, {id: 'längd', name: 'längd'}]);
  outer.setFieldValue('Mät igen', 'NAME');
  syncFunctions(workspace);
  const expected = workspaceToHubProgram(workspace, 'mätprogram');
  const ids = {outer: outer.id, inner: inner.id, call: invoke.id, reference: context.id, value: value.id};
  save(workspace, 'mätprogram');
  setLanguage('sv');
  persistLanguage();

  const reloaded = fixture.open();
  assert.equal(load(reloaded), 'mätprogram');
  const assertRestored = (restored) => {
    assert.deepEqual(workspaceToHubProgram(restored, 'mätprogram'), expected);
    assert.equal(restored.getBlockById(ids.outer).getFieldValue('NAME'), 'Mät igen');
    assert.equal(restored.getBlockById(ids.inner).getFieldValue('NAME'), 'Pause');
    const restoredCall = restored.getBlockById(ids.call);
    assert.deepEqual(restoredCall.inputList.slice(1).map(({name}) => name), ['ARG_tid', 'ARG_längd']);
    assert.equal(restoredCall.getInputTargetBlock('ARG_tid').id, ids.value);
    assert.equal(restored.getBlockById(ids.reference).getFieldValue('PARAMETER'), 'sekunder');
  };
  assertRestored(reloaded);
  assert.match(reloaded.getBlockById(ids.call).toString(), /Anropa funktion Mät igen/);
  assert.match(reloaded.getBlockById(ids.outer).toString(), /Definiera funktion/);
  assert.ok(reloaded.getToolbox().getToolboxItems().some((item) => item.getName() === 'Funktioner'));

  const english = fixture.open('en', snapshotWorkspace(reloaded));
  assertRestored(english);
  assert.match(english.getBlockById(ids.call).toString(), /Call function Mät igen/);
  const reordered = snapshotWorkspace(english);
  reordered.blocks.blocks.blocks.reverse();
  const swedish = fixture.open('sv', reordered);
  assertRestored(swedish);
  assert.match(swedish.getBlockById(ids.call).toString(), /Anropa funktion Mät igen/);
});

test('switching languages preserves a deleted definition in Undo and keeps its call connected', async (t) => {
  const fixture = renderedWorkspace(t);
  const workspace = fixture.open();
  const definition = define(workspace, 'Beep', ['duration']);
  const call = fromFlyout(workspace, callType, definition.id);
  const value = number(workspace, 5);
  connect(call, 'ARG_duration', value);
  const expected = workspaceToHubProgram(workspace, 'demo');
  const {id: definitionId} = definition;
  const {id: callId} = call;
  const {id: valueId} = value;
  workspace.clearUndo();
  const removed = new Promise((resolve) => workspace.addChangeListener((event) => {
    if (event.type === Blockly.Events.BLOCK_DELETE && event.blockId === definitionId) resolve();
  }));
  definition.dispose();
  await removed;
  save(workspace, 'demo');
  const swedish = fixture.open('sv', snapshotWorkspace(workspace));
  assert.equal(swedish.getBlockById(definitionId), null);
  const restoredCall = swedish.getBlockById(callId);
  assert.equal(restoredCall.getInputTargetBlock('ARG_duration').id, valueId);
  assert.match(restoredCall.getIcon(Blockly.icons.WarningIcon.TYPE).getText(), /Okänd funktion/);
  assert.throws(() => workspaceToHubProgram(swedish, 'demo'), /Okänd funktion/);
  swedish.undo();
  assert.deepEqual(workspaceToHubProgram(swedish, 'demo'), expected);
  const reloaded = fixture.open('en');
  assert.equal(load(reloaded), 'demo');
  assert.equal(reloaded.getBlockById(callId).getInputTargetBlock('ARG_duration').id, valueId);
  assert.throws(() => workspaceToHubProgram(reloaded, 'demo'), /Unknown function/);
});

test('a removed parameter reference survives reload and shows its localized warning', (t) => {
  const fixture = renderedWorkspace(t);
  const workspace = fixture.open();
  const definition = define(workspace, 'Pause', ['duration']);
  const wait = workspace.newBlock('hub_wait');
  const reference = fromFlyout(workspace, parameterType, definition.id, 'duration');
  connect(definition, 'BODY', wait);
  connect(wait, 'DURATION', reference);
  definition.setParameters([]);
  save(workspace, 'demo');

  const swedish = fixture.open('sv');
  assert.equal(load(swedish), 'demo');
  const restored = swedish.getBlockById(reference.id);
  assert.equal(restored.getParent().id, wait.id);
  assert.equal(restored.reference.functionId, definition.id);
  assert.equal(restored.reference.parameterId, 'duration');
  assert.equal(restored.getFieldValue('PARAMETER'), 'duration');
  assert.match(restored.getIcon(Blockly.icons.WarningIcon.TYPE).getText(), /Parametern "duration" är inte längre definierad/);
  assert.throws(() => workspaceToHubProgram(swedish, 'demo'), /Parametern "duration" är inte längre definierad/);
});

test('older robot-only workspaces still migrate through local storage', (t) => {
  const fixture = renderedWorkspace(t);
  const workspace = fixture.open();
  workspace.newBlock('robot_task');
  window.localStorage.setItem('shinyRoboticsWorkspace', JSON.stringify(Blockly.serialization.workspaces.save(workspace)));
  const migrated = fixture.open();
  assert.equal(load(migrated), 'my-first-program');
  const program = workspaceToHubProgram(migrated, 'my-first-program');
  assert.equal(program.steps[0].op, 'execute_on_robot');
  assert.deepEqual(program.steps[0].program.tasks, [{id: 'main', steps: []}]);
  assert.equal(Object.hasOwn(program, 'functions'), false);
  assert.ok(window.localStorage.getItem('shinyRoboticsHubWorkspaceV1'));
});
