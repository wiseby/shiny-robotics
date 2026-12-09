import * as Blockly from 'blockly';

export const blocks = Blockly.common.createBlockDefinitionsFromJsonArray([
  {
    type: 'robot_parallel',
    tooltip: '%{BKY_SHINY_PARALLEL_HELP}',
    message0: '%{BKY_SHINY_PARALLEL}',
    message1: '%{BKY_SHINY_BRANCH_A}',
    args1: [{type: 'input_statement', name: 'BRANCH_A', check: 'RobotStep'}],
    message2: '%{BKY_SHINY_BRANCH_B}',
    args2: [{type: 'input_statement', name: 'BRANCH_B', check: 'RobotStep'}],
    previousStatement: 'RobotStep',
    nextStatement: 'RobotStep',
    colour: 290,
  },
]);
