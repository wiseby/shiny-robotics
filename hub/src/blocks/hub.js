import * as Blockly from 'blockly';

const value = (name) => ({type: 'input_value', name, check: 'HubValue'});
const stack = (name, check = 'HubStep', tooltip) => ({type: 'input_statement', name, check});
const field = (name, text) => ({type: 'field_input', name, text});
const operator = (options) => ({type: 'field_dropdown', name: 'OP', options});
const step = (type, message0, args0, check = 'HubStep', tooltip) => ({
  type, message0, args0, tooltip, previousStatement: check, nextStatement: check,
  colour: check === 'HubStep' ? 195 : 230,
});
const expression = (type, message0, args0) => ({
  type, message0, args0, output: 'HubValue', colour: 25,
});

export const blocks = Blockly.common.createBlockDefinitionsFromJsonArray([
  step('hub_robot', '%{BKY_SHINY_HUB_ROBOT}', [stack('TASKS', 'RobotTask')], 'HubStep', '%{BKY_SHINY_HUB_ROBOT_HELP}'),
  step('hub_wait', '%{BKY_SHINY_HUB_WAIT}', [value('DURATION')], 'HubStep', '%{BKY_SHINY_HUB_WAIT_HELP}'),
  step('hub_assign', '%{BKY_SHINY_HUB_ASSIGN}', [field('NAME', 'speed'), value('VALUE')], 'HubStep', '%{BKY_SHINY_HUB_ASSIGN_HELP}'),
  step('hub_if', '%{BKY_SHINY_HUB_IF}', [value('CONDITION'), stack('THEN'), stack('ELSE')], 'HubStep', '%{BKY_SHINY_HUB_IF_HELP}'),
  step('hub_repeat', '%{BKY_SHINY_HUB_REPEAT}', [value('COUNT'), stack('BODY')], 'HubStep', '%{BKY_SHINY_HUB_REPEAT_HELP}'),
  step('hub_while', '%{BKY_SHINY_HUB_WHILE}', [value('CONDITION'), stack('BODY')], 'HubStep', '%{BKY_SHINY_HUB_WHILE_HELP}'),
  expression('hub_number', '%1', [{type: 'field_number', name: 'VALUE', value: 0}]),
  expression('hub_boolean', '%1', [{type: 'field_dropdown', name: 'VALUE', options: [['%{BKY_SHINY_TRUE}', 'true'], ['%{BKY_SHINY_FALSE}', 'false']]}]),
  expression('hub_text', '%{BKY_SHINY_TEXT}', [field('VALUE', '')]),
  expression('hub_variable', '%{BKY_SHINY_VARIABLE}', [field('NAME', 'speed')]),
  expression('hub_arithmetic', '%1 %2 %3', [value('LEFT'), operator([
    ['+', 'add'], ['−', 'sub'], ['×', 'mul'], ['÷', 'div'], ['%{BKY_SHINY_MOD}', 'mod'],
  ]), value('RIGHT')]),
  expression('hub_compare', '%1 %2 %3', [value('LEFT'), operator([
    ['<', 'lt'], ['≤', 'lte'], ['>', 'gt'], ['≥', 'gte'], ['=', 'eq'], ['≠', 'ne'],
  ]), value('RIGHT')]),
  expression('hub_logic', '%1 %2 %3', [value('LEFT'), operator([
    ['%{BKY_SHINY_AND}', 'and'], ['%{BKY_SHINY_OR}', 'or'],
  ]), value('RIGHT')]),
  expression('hub_not', '%{BKY_SHINY_NOT}', [value('OPERAND')]),
  step('robot_wait_value', '%{BKY_SHINY_WAIT_VALUE}', [value('DURATION')], 'RobotStep'),
  step('robot_motor_set_speed_value', '%{BKY_SHINY_SPEED_VALUE}', [value('MOTOR'), value('SPEED')], 'RobotStep', '%{BKY_SHINY_SPEED_HELP}'),
  step('robot_motor_move_value', '%{BKY_SHINY_MOVE_VALUE}', [value('MOTOR'), operator([
    ['%{BKY_SHINY_FORWARD}', 'motor.forward'], ['%{BKY_SHINY_BACKWARD}', 'motor.backward'], ['%{BKY_SHINY_STOP}', 'motor.stop'],
  ])], 'RobotStep'),
]);
