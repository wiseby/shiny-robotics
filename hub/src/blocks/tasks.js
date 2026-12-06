import * as Blockly from 'blockly';

export const blocks = Blockly.common.createBlockDefinitionsFromJsonArray([
  {
    type: 'robot_task',
    message0: 'Task',
    message1: 'Put instructions here %1',
    args1: [{type: 'input_statement', name: 'BODY', check: 'RobotStep'}],
    previousStatement: 'RobotTask',
    nextStatement: 'RobotTask',
    colour: 160,
  },
]);
