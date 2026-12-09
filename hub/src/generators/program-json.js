import {t} from '../i18n/index.js';
export function workspaceToProgram(workspace) {
  return robotProgram(workspace.getTopBlocks(true), 'my-first-program');
}

export function robotProgram(tasks, programId, readValue) {
  return {
    format: 'shiny-robotics',
    version: 1,
    program_id: programId,
    tasks: tasks.map((block, index) => taskToObject(block, index, readValue)),
  };
}

function taskToObject(block, index, readValue) {
  if (block.type !== 'robot_task') {
    throw new Error(t('validation.topLevelTask'));
  }
  return {
    id: index === 0 ? 'main' : `task-${index + 1}`,
    steps: statementToSteps(block.getInputTargetBlock('BODY'), readValue),
  };
}

function statementToSteps(firstBlock, readValue) {
  const steps = [];
  for (let block = firstBlock; block; block = block.getNextBlock()) {
    steps.push(blockToOperation(block, readValue));
  }
  return steps;
}

function blockToOperation(block, readValue) {
  switch (block.type) {
    case 'robot_motor_set_speed':
      return {
        op: 'motor.set_speed',
        motor: Number(block.getFieldValue('MOTOR')),
        speed: block.getFieldValue('SPEED'),
      };
    case 'robot_motor_forward':
      return {op: 'motor.forward', motor: Number(block.getFieldValue('MOTOR'))};
    case 'robot_motor_backward':
      return {op: 'motor.backward', motor: Number(block.getFieldValue('MOTOR'))};
    case 'robot_motor_stop':
      return {op: 'motor.stop', motor: Number(block.getFieldValue('MOTOR'))};
    case 'robot_wait':
      return {op: 'wait', duration_ms: block.getFieldValue('SECONDS') * 1000};
    case 'robot_wait_value':
      return {op: 'wait', duration_ms: readValue(block, 'DURATION', 'duration')};
    case 'robot_motor_set_speed_value':
      return {
        op: 'motor.set_speed',
        motor: readValue(block, 'MOTOR', 'motor ID'),
        speed: readValue(block, 'SPEED', 'motor speed'),
      };
    case 'robot_motor_move_value':
      return {op: block.getFieldValue('OP'), motor: readValue(block, 'MOTOR', 'motor ID')};
    case 'robot_parallel':
      return {
        op: 'parallel',
        branches: ['BRANCH_A', 'BRANCH_B'].map((input) => ({
          steps: statementToSteps(block.getInputTargetBlock(input), readValue),
        })),
      };
    default:
      throw new Error(t('validation.unsupportedBlock', {type: block.type}));
  }
}
