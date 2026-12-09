import * as Blockly from 'blockly';

export const blocks = Blockly.common.createBlockDefinitionsFromJsonArray([
  {
    type: 'robot_task',
    tooltip: '%{BKY_SHINY_TASK_HELP}',
    message0: '%{BKY_SHINY_TASK}',
    message1: '%{BKY_SHINY_TASK_BODY}',
    args1: [{type: 'input_statement', name: 'BODY', check: 'RobotStep'}],
    previousStatement: 'RobotTask',
    nextStatement: 'RobotTask',
    colour: 160,
  },
]);
