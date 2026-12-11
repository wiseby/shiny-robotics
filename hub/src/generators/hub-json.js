import {t} from '../i18n/index.js';
import {robotProgram, robotSteps} from './program-json.js';
import {validateProgram} from '../validation/program.js';
import {
  argumentInput, callType, definitionType, parameterType, robotDefinitionType, robotLocalGetType,
} from '../blocks/functions.js';

function* chain(firstBlock) {
  for (let block = firstBlock; block; block = block.getNextBlock()) yield block;
}

export function workspaceToHubProgram(workspace, programId) {
  if (!programId.trim()) throw new Error(t('validation.programId'));
  if (workspace.getAllBlocks(false).length > 1000) throw new Error(t('validation.blockLimit'));
  const top = workspace.getTopBlocks(false);
  const roots = top.filter((block) => ![definitionType, robotDefinitionType].includes(block.type));
  const definitions = top.filter((block) => block.type === definitionType);
  const robotDefinitions = top.filter((block) => block.type === robotDefinitionType);
  if (roots.length > 1 || (roots.length === 1 && !roots[0].type.startsWith('hub_'))) {
    throw new Error(t('validation.root'));
  }

  // Definitions are unordered semantically. Keep generated JSON independent of workspace load order.
  definitions.sort((left, right) => left.id === right.id ? 0 : left.id < right.id ? -1 : 1);
  const signatures = readSignatures([...definitions, ...robotDefinitions]);
  const functions = new Map(definitions.map(({id}) => [id, {...signatures.get(id), body: []}]));
  const robotFunctions = new Map(robotDefinitions.map((definition) => [definition.id, definition]));
  const expansion = robotExpansion(robotFunctions, signatures);
  for (const definition of robotDefinitions) {
    const scope = signatures.get(definition.id);
    // Validate unused definitions with symbolic values for their own parameters.
    expansion.body(definition, scope, [definition.id], false);
  }
  const dependencies = new Map();
  let containerCount = 0;
  function steps(firstBlock, depth, scope) {
    checkDepth(depth);
    return Array.from(chain(firstBlock), (block) => {
      const read = (input, expected) => readValue(block, input, expected, depth + 1, scope);
      const body = (input) => steps(block.getInputTargetBlock(input), depth + 1, scope);
      switch (block.type) {
        case callType: {
          const target = functions.get(block.signature.functionId);
          if (!target) throw new Error(t('validation.unknownFunction'));
          if (scope) dependencies.get(scope.id).add(target.id);
          const argumentsById = Object.fromEntries(callArguments(block, target, (_, input) => read(input)));
          return {op: 'call', function_id: target.id, arguments: argumentsById};
        }
        case 'hub_robot': {
          const tasks = [...chain(block.getInputTargetBlock('TASKS'))];
          const program = robotProgram(tasks, `${programId}-robot-${++containerCount}`,
            (owner, input, expected) => readValue(owner, input, expected, depth + 1, scope),
            expansion.context([]));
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

  const program = {format: 'shiny-robotics-hub', version: 1, program_id: programId, steps: steps(roots[0], 0)};
  for (const definition of definitions) {
    const scope = functions.get(definition.id);
    dependencies.set(scope.id, new Set());
    scope.body = steps(definition.getInputTargetBlock('BODY'), 0, scope);
  }
  checkCallCycles(functions, dependencies);
  if (functions.size) program.functions = [...functions.values()];
  return program;
}

function readSignatures(definitions) {
  const names = new Set();
  return new Map(definitions.map((definition) => {
    const name = definition.getFieldValue('NAME');
    if (!name.trim()) throw new Error(t('validation.functionName'));
    if (names.has(name)) throw new Error(t('validation.duplicateFunction', {name}));
    names.add(name);
    const parameterNames = new Set();
    for (const parameter of definition.parameters) {
      if (!parameter.name.trim() || parameterNames.has(parameter.name)) {
        throw new Error(t('validation.parameterName', {name}));
      }
      parameterNames.add(parameter.name);
    }
    return [definition.id, {id: definition.id, name, parameters: definition.parameters}];
  }));
}

function callArguments(block, target, read) {
  return target.parameters.map(({id, name}) => {
    const input = argumentInput(id);
    if (!block.getInputTargetBlock(input)) {
      throw new Error(t('validation.missingArgument', {name, functionName: target.name}));
    }
    return [id, read(block, input)];
  });
}

function robotExpansion(functions, signatures) {
  // A small workspace can expand exponentially through repeated calls or arguments.
  let remaining = 12000;
  const visit = () => {
    if (--remaining < 0) throw new Error(t('validation.robotExpansionLimit'));
  };
  function checkExpression(value, depth = 0) {
    checkDepth(depth);
    visit();
    if (typeof value === 'object') {
      for (const child of Object.values(value)) checkExpression(child, depth + 1);
    }
    return value;
  }
  function body(definition, scope, chain, inBranch) {
    const frame = robotScope(chain, {...scope, locals: new Map()});
    return robotSteps(definition.getInputTargetBlock('BODY'), frame.readValue, frame.expansion, inBranch);
  }
  function robotScope(chain, scope) {
    return {
      readValue: (owner, input, expected) => checkExpression(readValue(owner, input, expected, 0, scope)),
      expansion: context(chain, scope),
    };
  }
  function context(chain, scope) {
    return {
      visit,
      branch: scope ? () => robotScope(chain, {...scope, locals: new Map(scope.locals)}) : undefined,
      assign(block, read) {
        if (!scope) throw new Error(t('validation.robotLocalScope'));
        const name = localName(block);
        const value = read(block, 'VALUE');
        scope.locals.set(name, value);
      },
      call(block, read, inBranch) {
        const id = block.signature.functionId;
        const definition = functions.get(id);
        if (!definition) throw new Error(t('validation.unknownFunction'));
        const target = signatures.get(id);
        if (chain.includes(id)) throw new Error(t('validation.recursiveFunction', {name: target.name}));
        checkDepth(chain.length + 1);
        const bindings = new Map(callArguments(block, target, (owner, input) =>
          checkExpression(read(owner, input))));
        return body(definition, {...target, bindings}, [...chain, id], inBranch);
      },
    };
  }
  return {body, context};
}

function checkCallCycles(functions, dependencies) {
  const active = new Set();
  const visited = new Set();
  function visit(id) {
    if (active.has(id)) throw new Error(t('validation.recursiveFunction', {name: functions.get(id).name}));
    if (visited.has(id)) return;
    active.add(id);
    for (const target of dependencies.get(id)) visit(target);
    active.delete(id);
    visited.add(id);
  }
  for (const id of functions.keys()) visit(id);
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

function localName(block) {
  const name = block.getFieldValue('NAME').trim();
  if (!name) throw new Error(t('validation.robotLocalName'));
  return name;
}

function readValue(block, input, expected, depth, scope) {
  checkDepth(depth);
  const target = block.getInputTargetBlock(input);
  if (!target) throw new Error(t('validation.missingInput', {input: t(`inputs.${input.toLowerCase()}`)}));
  const result = expression(target, depth, scope);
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

function expression(block, depth, scope) {
  const read = (input) => readValue(block, input, undefined, depth + 1, scope);
  switch (block.type) {
    case robotLocalGetType: {
      if (!scope?.locals) throw new Error(t('validation.robotLocalScope'));
      const name = localName(block);
      if (!scope.locals.has(name)) throw new Error(t('validation.robotLocalUnset', {name}));
      return scope.locals.get(name);
    }
    case parameterType: {
      const {functionId, parameterId} = block.reference;
      if (!scope || scope.id !== functionId) {
        throw new Error(t('validation.parameterScope'));
      }
      if (!scope.parameters.some(({id}) => id === parameterId)) {
        throw new Error(t('validation.unknownParameter', {name: block.reference.name}));
      }
      return scope.bindings?.get(parameterId) ?? {parameter: parameterId};
    }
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
