import assert from 'node:assert/strict';
import test from 'node:test';
import * as Blockly from 'blockly';
import {blocks as control} from '../src/blocks/control.js';
import {blocks as motors} from '../src/blocks/motors.js';
import {blocks as tasks} from '../src/blocks/tasks.js';
import {blocks as timing} from '../src/blocks/timing.js';
import {workspaceToProgram} from '../src/generators/program-json.js';
import {validateProgram} from '../src/validation/program.js';
import {validateWorkspace} from '../src/validation/workspace.js';
import {applyBlocklyMessages} from '../src/localized-workspace.js';

applyBlocklyMessages();
Blockly.common.defineBlocks({...control, ...motors, ...tasks, ...timing});

function stack(parent, input, ...blocks) {
  parent.getInput(input).connection.connect(blocks[0].previousConnection);
  for (let index = 1; index < blocks.length; index++) {
    blocks[index - 1].nextConnection.connect(blocks[index].previousConnection);
  }
}

test('generates canonical operations and task IDs in workspace order', (t) => {
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  const secondary = ws.newBlock('robot_task');
  secondary.moveBy(0, 100);
  const task = ws.newBlock('robot_task');
  const speed = ws.newBlock('robot_motor_set_speed');
  const parallel = ws.newBlock('robot_parallel');
  const forward = ws.newBlock('robot_motor_forward');
  const backward = ws.newBlock('robot_motor_backward');
  backward.setFieldValue('1', 'MOTOR');
  const waitA = ws.newBlock('robot_wait');
  const waitB = ws.newBlock('robot_wait');
  waitB.setFieldValue(3, 'SECONDS');
  const stop = ws.newBlock('robot_motor_stop');
  stack(task, 'BODY', speed, parallel, stop);
  stack(parallel, 'BRANCH_A', forward, waitA);
  stack(parallel, 'BRANCH_B', backward, waitB);

  const expected = {
    format: 'shiny-robotics',
    version: 1,
    program_id: 'my-first-program',
    tasks: [
      {
        id: 'main',
        steps: [
          {op: 'motor.set_speed', motor: 0, speed: 60},
          {op: 'parallel', branches: [
            {steps: [{op: 'motor.forward', motor: 0}, {op: 'wait', duration_ms: 2000}]},
            {steps: [{op: 'motor.backward', motor: 1}, {op: 'wait', duration_ms: 3000}]},
          ]},
          {op: 'motor.stop', motor: 0},
        ],
      },
      {id: 'task-2', steps: []},
    ],
  };
  assert.equal(validateWorkspace(ws).valid, true);
  assert.deepEqual(workspaceToProgram(ws), expected);
  assert.equal(validateProgram(expected).valid, true);

  const restored = new Blockly.Workspace();
  t.after(() => restored.dispose());
  Blockly.serialization.workspaces.load(Blockly.serialization.workspaces.save(ws), restored);
  assert.deepEqual(workspaceToProgram(restored), expected);
});

test('rejects empty workspaces, loose instructions, and nested parallel blocks', (t) => {
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  assert.equal(validateWorkspace(ws).valid, false);
  const task = ws.newBlock('robot_task');
  assert.equal(validateWorkspace(ws).valid, true);
  const parallel = ws.newBlock('robot_parallel');
  assert.equal(validateWorkspace(ws).valid, false);
  stack(task, 'BODY', parallel);
  assert.equal(validateWorkspace(ws).valid, true);
  assert.deepEqual(workspaceToProgram(ws).tasks[0].steps, [
    {op: 'parallel', branches: [{steps: []}, {steps: []}]},
  ]);
  stack(parallel, 'BRANCH_B', ws.newBlock('robot_parallel'));
  assert.equal(validateWorkspace(ws).valid, false);
});
