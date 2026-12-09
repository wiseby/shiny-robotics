import {t} from '../i18n/index.js';
import {robotProgram} from './program-json.js';
import {validateProgram} from '../validation/program.js';

function* chain(firstBlock) {
  for (let block = firstBlock; block; block = block.getNextBlock()) yield block;
}

export function workspaceToHubProgram(workspace, programId) {
  if (!programId.trim()) throw new Error(t('validation.programId'));
  if (workspace.getAllBlocks(false).length > 1000) throw new Error(t('validation.blockLimit'));
  const roots = workspace.getTopBlocks(false);
  if (roots.length > 1 || (roots.length === 1 && !roots[0].type.startsWith('hub_'))) {
    throw new Error(t('validation.root'));
  }

  let containerCount = 0;
  function steps(firstBlock, depth) {
    checkDepth(depth);
    return Array.from(chain(firstBlock), (block) => {
      const read = (input, expected) => readValue(block, input, expected, depth + 1);
      const body = (input) => steps(block.getInputTargetBlock(input), depth + 1);
      switch (block.type) {
        case 'hub_robot': {
          const tasks = [...chain(block.getInputTargetBlock('TASKS'))];
          const program = robotProgram(tasks, `${programId}-robot-${++containerCount}`, readValue);
          const {errors} = validateProgram(program, {template: true});
          if (errors.length) {
            throw new Error(t('validation.container', {index: containerCount, message: errors[0].message}));
          }
          return {op: 'execute_on_robot', program};
        }
        case 'hub_wait':
          return {op: 'wait', duration_ms: read('DURATION', 'duration')};
        case 'hub_assign':
          return {op: 'set_variable', name: variableName(block), value: read('VALUE')};
        case 'hub_if':
          return {op: 'if', condition: read('CONDITION', 'boolean'), then: body('THEN'), else: body('ELSE')};
        case 'hub_repeat':
          return {op: 'repeat', count: read('COUNT', 'count'), steps: body('BODY')};
        case 'hub_while':
          return {op: 'while', condition: read('CONDITION', 'boolean'), steps: body('BODY')};
        default:
          throw new Error(t('validation.looseValue'));
      }
    });
  }

  return {format: 'shiny-robotics-hub', version: 1, program_id: programId, steps: steps(roots[0], 0)};
}

function checkDepth(depth) {
  if (depth > 32) throw new Error(t('validation.nesting'));
}

function variableName(block) {
  const name = block.getFieldValue('NAME');
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error(t('validation.variableName'));
  }
  return name;
}

function readValue(block, input, expected, depth = 0) {
  checkDepth(depth);
  const target = block.getInputTargetBlock(input);
  if (!target) throw new Error(t('validation.missingInput', {input: t(`inputs.${input.toLowerCase()}`)}));
  const result = expression(target, depth);
  if (typeof result === 'object' || expected === undefined) return result;
  if (expected === 'boolean') {
    if (typeof result !== 'boolean') throw new Error(t('validation.boolean'));
  } else if (!Number.isSafeInteger(result) || result < 0 || (expected === 'motor speed' && result > 100)) {
    throw new Error(expected === 'motor speed'
      ? t('validation.speed')
      : t('validation.nonnegative', {input: t(expected === 'motor ID' ? 'inputs.motorId' : `inputs.${expected}`)}));
  }
  return result;
}

function expression(block, depth) {
  const read = (input) => readValue(block, input, undefined, depth + 1);
  switch (block.type) {
    case 'hub_number': {
      const number = block.getFieldValue('VALUE');
      if (!Number.isFinite(number)) throw new Error(t('validation.finite'));
      return number;
    }
    case 'hub_boolean':
      return block.getFieldValue('VALUE') === 'true';
    case 'hub_text':
      return block.getFieldValue('VALUE');
    case 'hub_variable':
      return {var: variableName(block)};
    case 'hub_not':
      return {operator: 'not', operand: read('OPERAND')};
    case 'hub_arithmetic':
    case 'hub_compare':
    case 'hub_logic':
      return {operator: block.getFieldValue('OP'), left: read('LEFT'), right: read('RIGHT')};
    default:
      throw new Error(t('validation.valueBlock'));
  }
}
