import assert from 'node:assert/strict';
import test from 'node:test';
import * as Blockly from 'blockly';
import {blocks as hub} from '../src/blocks/hub.js';
import {blocks as control} from '../src/blocks/control.js';
import {blocks as tasks} from '../src/blocks/tasks.js';
import {workspaceToHubProgram} from '../src/generators/hub-json.js';
import {validateProgram} from '../src/validation/program.js';
import {applyBlocklyMessages} from '../src/localized-workspace.js';

applyBlocklyMessages();
Blockly.common.defineBlocks({...hub, ...control, ...tasks});

test('generates a sequential hub program with a robot template inside a loop', (t) => {
  const workspace = new Blockly.Workspace();
  t.after(() => workspace.dispose());
  const repeat = workspace.newBlock('hub_repeat');
  const count = workspace.newBlock('hub_number');
  count.setFieldValue(3, 'VALUE');
  repeat.getInput('COUNT').connection.connect(count.outputConnection);

  const container = workspace.newBlock('hub_robot');
  repeat.getInput('BODY').connection.connect(container.previousConnection);
  const task = workspace.newBlock('robot_task');
  container.getInput('TASKS').connection.connect(task.previousConnection);
  const parallel = workspace.newBlock('robot_parallel');
  task.getInput('BODY').connection.connect(parallel.previousConnection);
  const wait = workspace.newBlock('robot_wait_value');
  parallel.getInput('BRANCH_B').connection.connect(wait.previousConnection);
  const duration = workspace.newBlock('hub_variable');
  duration.setFieldValue('duration', 'NAME');
  wait.getInput('DURATION').connection.connect(duration.outputConnection);

  const program = workspaceToHubProgram(workspace, 'demo');
  assert.equal(program.format, 'shiny-robotics-hub');
  assert.equal(program.program_id, 'demo');
  assert.equal(program.steps[0].op, 'repeat');
  assert.equal(program.steps[0].count, 3);
  const invocation = program.steps[0].steps[0];
  assert.equal(invocation.op, 'execute_on_robot');
  assert.deepEqual(invocation.program, {
    format: 'shiny-robotics',
    version: 1,
    program_id: 'demo-robot-1',
    tasks: [{id: 'main', steps: [{
      op: 'parallel',
      branches: [{steps: []}, {steps: [{op: 'wait', duration_ms: {var: 'duration'}}]}],
    }]}],
  });
  assert.equal(validateProgram(invocation.program).valid, false);

  const restored = new Blockly.Workspace();
  t.after(() => restored.dispose());
  Blockly.serialization.workspaces.load(Blockly.serialization.workspaces.save(workspace), restored);
  assert.deepEqual(workspaceToHubProgram(restored, 'demo'), program);
});

test('rejects incomplete values, invalid literals and disconnected stacks', (t) => {
  const workspace = new Blockly.Workspace();
  t.after(() => workspace.dispose());
  const wait = workspace.newBlock('hub_wait');
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /Connect a value/);

  const number = workspace.newBlock('hub_number');
  number.setFieldValue(1.5, 'VALUE');
  wait.getInput('DURATION').connection.connect(number.outputConnection);
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /whole number/);

  number.setFieldValue(1500, 'VALUE');
  assert.deepEqual(workspaceToHubProgram(workspace, 'demo').steps, [{op: 'wait', duration_ms: 1500}]);
  workspace.newBlock('hub_wait');
  assert.throws(() => workspaceToHubProgram(workspace, 'demo'), /one sequence/);
});
