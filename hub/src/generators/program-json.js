export function workspaceToProgram(workspace) {
  return {
    format: 'shiny-robotics',
    version: 1,
    program_id: 'my-first-program',
    tasks: workspace.getTopBlocks(true).map(taskToObject),
  };
}

function taskToObject(block, index) {
  if (block.type !== 'robot_task') {
    throw new Error('Every top-level block must be a Task.');
  }
  return {
    id: index === 0 ? 'main' : `task-${index + 1}`,
    steps: statementToSteps(block.getInputTargetBlock('BODY')),
  };
}

function statementToSteps(firstBlock) {
  const steps = [];
  for (let block = firstBlock; block; block = block.getNextBlock()) {
    steps.push(blockToOperation(block));
  }
  return steps;
}

function blockToOperation(block) {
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
    case 'robot_parallel':
      return {
        op: 'parallel',
        branches: ['BRANCH_A', 'BRANCH_B'].map((input) => ({
          steps: statementToSteps(block.getInputTargetBlock(input)),
        })),
      };
    default:
      throw new Error(`Unsupported block type "${block.type}".`);
  }
}
