import * as Blockly from 'blockly';

const value = (name) => ({type: 'input_value', name, check: 'HubValue'});
const stack = (name, check = 'HubStep') => ({type: 'input_statement', name, check});
const field = (name, text) => ({type: 'field_input', name, text});
const operator = (options) => ({type: 'field_dropdown', name: 'OP', options});
const step = (type, message0, args0, check = 'HubStep') => ({
  type, message0, args0, previousStatement: check, nextStatement: check,
  colour: check === 'HubStep' ? 195 : 230,
});
const expression = (type, message0, args0) => ({
  type, message0, args0, output: 'HubValue', colour: 25,
});

export const blocks = Blockly.common.createBlockDefinitionsFromJsonArray([
  step('hub_robot', 'Execute on robot %1', [stack('TASKS', 'RobotTask')]),
  step('hub_wait', 'Wait %1 ms on hub', [value('DURATION')]),
  step('hub_assign', 'Set variable %1 to %2', [field('NAME', 'speed'), value('VALUE')]),
  step('hub_if', 'If %1 then %2 else %3', [value('CONDITION'), stack('THEN'), stack('ELSE')]),
  step('hub_repeat', 'Repeat %1 times %2', [value('COUNT'), stack('BODY')]),
  step('hub_while', 'While %1 %2', [value('CONDITION'), stack('BODY')]),
  expression('hub_number', '%1', [{type: 'field_number', name: 'VALUE', value: 0}]),
  expression('hub_boolean', '%1', [{type: 'field_dropdown', name: 'VALUE', options: [['true', 'true'], ['false', 'false']]}]),
  expression('hub_text', 'Text %1', [field('VALUE', '')]),
  expression('hub_variable', 'Variable %1', [field('NAME', 'speed')]),
  expression('hub_arithmetic', '%1 %2 %3', [value('LEFT'), operator([
    ['+', 'add'], ['−', 'sub'], ['×', 'mul'], ['÷', 'div'], ['mod', 'mod'],
  ]), value('RIGHT')]),
  expression('hub_compare', '%1 %2 %3', [value('LEFT'), operator([
    ['<', 'lt'], ['≤', 'lte'], ['>', 'gt'], ['≥', 'gte'], ['=', 'eq'], ['≠', 'ne'],
  ]), value('RIGHT')]),
  expression('hub_logic', '%1 %2 %3', [value('LEFT'), operator([
    ['and', 'and'], ['or', 'or'],
  ]), value('RIGHT')]),
  expression('hub_not', 'not %1', [value('OPERAND')]),
  step('robot_wait_value', 'Wait %1 ms on robot', [value('DURATION')], 'RobotStep'),
  step('robot_motor_set_speed_value', 'Set motor %1 speed to %2%%', [value('MOTOR'), value('SPEED')], 'RobotStep'),
  step('robot_motor_move_value', 'Motor %1 %2', [value('MOTOR'), operator([
    ['forward', 'motor.forward'], ['backward', 'motor.backward'], ['stop', 'motor.stop'],
  ])], 'RobotStep'),
]);
