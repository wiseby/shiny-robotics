export function validateWorkspace(workspace) {
  const errors = [];
  const roots = workspace.getTopBlocks(false);
  if (!roots.some((block) => block.type === 'robot_task')) {
    errors.push({message: 'Add a Task block to start your program.'});
  }

  for (const block of roots) {
    if (block.type === 'robot_task') {
      validateStack(block.getInputTargetBlock('BODY'), false, errors);
    } else {
      errors.push({blockId: block.id, message: 'Place instructions inside a Task block.'});
    }
  }

  return {valid: errors.length === 0, errors};
}

function validateStack(firstBlock, inBranch, errors) {
  for (let block = firstBlock; block; block = block.getNextBlock()) {
    const message = validateBlock(block, inBranch, errors);
    if (message) errors.push({blockId: block.id, message});
  }
}

function validateBlock(block, inBranch, errors) {
  switch (block.type) {
    case 'robot_motor_set_speed': {
      const speed = block.getFieldValue('SPEED');
      if (!Number.isInteger(speed) || speed < 0 || speed > 100) {
        return 'Motor speed must be a whole number from 0 to 100.';
      }
      // Falls through to the motor selection check.
    }
    case 'robot_motor_forward':
    case 'robot_motor_backward':
    case 'robot_motor_stop':
      if (!['0', '1'].includes(block.getFieldValue('MOTOR'))) {
        return 'Select Motor A or Motor B.';
      }
      break;
    case 'robot_wait': {
      const seconds = block.getFieldValue('SECONDS');
      if (!Number.isInteger(seconds) || seconds < 0 || !Number.isSafeInteger(seconds * 1000)) {
        return 'Enter a non-negative whole number of seconds within the Wait block range.';
      }
      break;
    }
    case 'robot_parallel':
      if (inBranch) return 'A parallel branch cannot contain another parallel block.';
      for (const input of ['BRANCH_A', 'BRANCH_B']) {
        validateStack(block.getInputTargetBlock(input), true, errors);
      }
      break;
    default:
      return `Unsupported block type "${block.type}".`;
  }
}
