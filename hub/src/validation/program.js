const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = (value) => typeof value === 'string' && value.trim().length > 0;
const isNonNegativeInteger = (value) => Number.isInteger(value) && value >= 0;

/**
 * Validates canonical v1 data. Supply motorIds when the target robot is known.
 */
export function validateProgram(program, {motorIds, template = false} = {}) {
  const errors = [];
  const report = (path, code, message) => {
    errors.push({path, code, message, programId: program?.program_id});
  };
  if (!isObject(program)) {
    report('program', 'invalid_program', 'Program must be an object.');
    return {valid: false, errors};
  }

  if (program.format !== 'shiny-robotics') {
    report('format', 'unsupported_format', 'Expected the shiny-robotics format.');
  }
  if (program.version !== 1) {
    report('version', 'unsupported_version', 'Expected Program JSON version 1.');
  }
  if (!isId(program.program_id)) {
    report('program_id', 'invalid_program_id', 'Program ID must be a non-empty string.');
  }
  if (!Array.isArray(program.tasks) || program.tasks.length === 0) {
    report('tasks', 'invalid_tasks', 'Program must contain at least one task.');
    return {valid: false, errors};
  }

  const ids = new Set();
  for (const [index, task] of program.tasks.entries()) {
    const path = `tasks[${index}]`;
    if (!isObject(task)) {
      report(path, 'invalid_task', 'Task must be an object.');
      continue;
    }
    if (!isId(task.id)) {
      report(`${path}.id`, 'invalid_task_id', 'Task ID must be a non-empty string.');
    } else if (ids.has(task.id)) {
      report(`${path}.id`, 'duplicate_task_id', `Task ID "${task.id}" is already in use.`);
    }
    ids.add(task.id);
    const reportStep = (location, code, message) => {
      report(location, code, message);
      errors[errors.length - 1].taskId = task.id;
    };
    validateSteps(task.steps, `${path}.steps`, false, motorIds, template, reportStep);
  }
  return {valid: errors.length === 0, errors};
}

function validateSteps(steps, path, inBranch, motorIds, template, report) {
  if (!Array.isArray(steps)) {
    report(path, 'invalid_steps', 'Steps must be an array.');
    return;
  }
  for (const [index, step] of steps.entries()) {
    validateStep(step, `${path}[${index}]`, inBranch, motorIds, template, report);
  }
}

function validateStep(step, path, inBranch, motorIds, template, report) {
  if (!isObject(step)) {
    report(path, 'invalid_step', 'Step must be an object.');
    return;
  }
  // The hub generator has already checked expression shapes.
  const isExpression = (value) => template && isObject(value);
  switch (step.op) {
    case 'motor.set_speed':
    case 'motor.forward':
    case 'motor.backward':
    case 'motor.stop':
      if (!isExpression(step.motor)) {
        if (!isNonNegativeInteger(step.motor)) {
          report(`${path}.motor`, 'invalid_motor', 'Motor ID must be a non-negative integer.');
        } else if (motorIds && !motorIds.has(step.motor)) {
          report(`${path}.motor`, 'unavailable_motor', 'Motor ID is unavailable on this robot.');
        }
      }
      if (step.op === 'motor.set_speed' && !isExpression(step.speed) && (!isNonNegativeInteger(step.speed) || step.speed > 100)) {
        report(`${path}.speed`, 'invalid_speed', 'Motor speed must be an integer from 0 to 100.');
      }
      break;
    case 'wait':
      if (!isExpression(step.duration_ms) && !isNonNegativeInteger(step.duration_ms)) {
        report(`${path}.duration_ms`, 'invalid_duration', 'Wait duration must be a non-negative integer.');
      }
      break;
    case 'parallel':
      if (inBranch) {
        report(path, 'nested_parallel', 'A parallel branch cannot contain another parallel operation.');
      } else if (!Array.isArray(step.branches) || step.branches.length < 2) {
        report(`${path}.branches`, 'invalid_branches', 'Parallel requires at least two branches.');
      } else {
        for (const [index, branch] of step.branches.entries()) {
          const branchPath = `${path}.branches[${index}]`;
          if (isObject(branch)) {
            validateSteps(branch.steps, `${branchPath}.steps`, true, motorIds, template, report);
          } else {
            report(branchPath, 'invalid_branch', 'Branch must be an object.');
          }
        }
      }
      break;
    default:
      report(`${path}.op`, 'unsupported_operation', 'Unsupported program operation.');
  }
}
