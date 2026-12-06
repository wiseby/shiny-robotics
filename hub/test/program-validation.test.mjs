import assert from 'node:assert/strict';
import test from 'node:test';
import {validateProgram} from '../src/validation/program.js';

function program(...steps) {
  return {
    format: 'shiny-robotics',
    version: 1,
    program_id: 'test-program',
    tasks: [{id: 'main', steps}],
  };
}

test('accepts empty steps, zero values, and canonical parallel with more than two branches', () => {
  assert.equal(validateProgram(program()).valid, true);
  assert.equal(validateProgram(program(
    {op: 'motor.set_speed', motor: 0, speed: 0},
    {op: 'wait', duration_ms: 0},
    {op: 'parallel', branches: [{steps: []}, {steps: []}, {steps: []}]},
  )).valid, true);
});

test('reports invalid operations with their location', () => {
  const parallel = {op: 'parallel', branches: [{steps: []}, {steps: []}]};
  const result = validateProgram(program(
    {op: 'motor.set_speed', motor: 0, speed: 101},
    {op: 'wait', duration_ms: -1},
    {op: 'unknown'},
    {...parallel, branches: [{steps: [parallel]}, {steps: []}]},
  ));
  assert.equal(result.valid, false);
  assert.deepEqual(result.errors.map(({path, code}) => [path, code]), [
    ['tasks[0].steps[0].speed', 'invalid_speed'],
    ['tasks[0].steps[1].duration_ms', 'invalid_duration'],
    ['tasks[0].steps[2].op', 'unsupported_operation'],
    ['tasks[0].steps[3].branches[0].steps[0]', 'nested_parallel'],
  ]);
  assert.equal(result.errors[0].taskId, 'main');
  assert.equal(result.errors[0].programId, 'test-program');
});

test('validates task IDs and checks motor availability when a target is supplied', () => {
  const data = program({op: 'motor.stop', motor: 4});
  assert.equal(validateProgram(data).valid, true);
  assert.equal(validateProgram(data, {motorIds: new Set([0, 1])}).valid, false);
  data.tasks.push({id: 'main', steps: []}, {id: '', steps: []});
  assert.deepEqual(validateProgram(data).errors.map(({code}) => code), [
    'duplicate_task_id', 'invalid_task_id',
  ]);
});
