import {t} from '../i18n/index.js';
import {robotCallType, robotLocalSetType} from '../blocks/functions.js';
export function workspaceToProgram(workspace) {
  return robotProgram(workspace.getTopBlocks(true), 'my-first-program');
}

export function robotProgram(tasks, programId, readValue, expansion) {
  return {
    format: 'shiny-robotics',
    version: 1,
    program_id: programId,
    tasks: tasks.map((block, index) => taskToObject(block, index, readValue, expansion)),
  };
}

function taskToObject(block, index, readValue, expansion) {
  if (block.type !== 'robot_task') {
    throw new Error(t('validation.topLevelTask'));
  }
  return {
    id: index === 0 ? 'main' : `task-${index + 1}`,
    steps: robotSteps(block.getInputTargetBlock('BODY'), readValue, expansion),
  };
}

export function robotSteps(firstBlock, readValue, expansion, inBranch = false) {
  const steps = [];
  for (let block = firstBlock; block; block = block.getNextBlock()) {
    expansion?.visit();
    if (block.type === robotLocalSetType) {
      if (!expansion) throw new Error(t('validation.robotLocalScope'));
      expansion.assign(block, readValue);
    } else if (block.type === robotCallType && expansion) {
      steps.push(...expansion.call(block, readValue, inBranch));
    } else {
      steps.push(blockToOperation(block, readValue, expansion, inBranch));
    }
  }
  return steps;
}

function blockToOperation(block, readValue, expansion, inBranch) {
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
      if (expansion && inBranch) throw new Error(t('programValidation.nested_parallel'));
      return {
        op: 'parallel',
        branches: ['BRANCH_A', 'BRANCH_B'].map((input) => {
          const branch = expansion?.branch?.() ?? {readValue, expansion};
          return {
            steps: robotSteps(block.getInputTargetBlock(input), branch.readValue, branch.expansion, true),
          };
        }),
      };
    default:
      throw new Error(t('validation.unsupportedBlock', {type: block.type}));
  }
}
