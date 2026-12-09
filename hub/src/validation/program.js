import {t} from '../i18n/index.js';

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
    report('program', 'invalid_program', t('programValidation.invalid_program'));
    return {valid: false, errors};
  }

  if (program.format !== 'shiny-robotics') {
    report('format', 'unsupported_format', t('programValidation.unsupported_format'));
  }
  if (program.version !== 1) {
    report('version', 'unsupported_version', t('programValidation.unsupported_version'));
  }
  if (!isId(program.program_id)) {
    report('program_id', 'invalid_program_id', t('programValidation.invalid_program_id'));
  }
  if (!Array.isArray(program.tasks) || program.tasks.length === 0) {
    report('tasks', 'invalid_tasks', t('programValidation.invalid_tasks'));
    return {valid: false, errors};
  }

  const ids = new Set();
  for (const [index, task] of program.tasks.entries()) {
    const path = `tasks[${index}]`;
    if (!isObject(task)) {
      report(path, 'invalid_task', t('programValidation.invalid_task'));
      continue;
    }
    if (!isId(task.id)) {
      report(`${path}.id`, 'invalid_task_id', t('programValidation.invalid_task_id'));
    } else if (ids.has(task.id)) {
      report(`${path}.id`, 'duplicate_task_id', t('programValidation.duplicate_task_id', {id: task.id}));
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
    report(path, 'invalid_steps', t('programValidation.invalid_steps'));
    return;
  }
  for (const [index, step] of steps.entries()) {
    validateStep(step, `${path}[${index}]`, inBranch, motorIds, template, report);
  }
}

function validateStep(step, path, inBranch, motorIds, template, report) {
  if (!isObject(step)) {
    report(path, 'invalid_step', t('programValidation.invalid_step'));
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
          report(`${path}.motor`, 'invalid_motor', t('programValidation.invalid_motor'));
        } else if (motorIds && !motorIds.has(step.motor)) {
          report(`${path}.motor`, 'unavailable_motor', t('programValidation.unavailable_motor'));
        }
      }
      if (step.op === 'motor.set_speed' && !isExpression(step.speed) && (!isNonNegativeInteger(step.speed) || step.speed > 100)) {
        report(`${path}.speed`, 'invalid_speed', t('programValidation.invalid_speed'));
      }
      break;
    case 'wait':
      if (!isExpression(step.duration_ms) && !isNonNegativeInteger(step.duration_ms)) {
        report(`${path}.duration_ms`, 'invalid_duration', t('programValidation.invalid_duration'));
      }
      break;
    case 'parallel':
      if (inBranch) {
        report(path, 'nested_parallel', t('programValidation.nested_parallel'));
      } else if (!Array.isArray(step.branches) || step.branches.length < 2) {
        report(`${path}.branches`, 'invalid_branches', t('programValidation.invalid_branches'));
      } else {
        for (const [index, branch] of step.branches.entries()) {
          const branchPath = `${path}.branches[${index}]`;
          if (isObject(branch)) {
            validateSteps(branch.steps, `${branchPath}.steps`, true, motorIds, template, report);
          } else {
            report(branchPath, 'invalid_branch', t('programValidation.invalid_branch'));
          }
        }
      }
      break;
    default:
      report(`${path}.op`, 'unsupported_operation', t('programValidation.unsupported_operation'));
  }
}
