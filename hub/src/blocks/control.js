import * as Blockly from 'blockly';

export const blocks = Blockly.common.createBlockDefinitionsFromJsonArray([
  {
    type: 'robot_parallel',
    message0: 'Run at the same time',
    message1: 'Branch A %1',
    args1: [{type: 'input_statement', name: 'BRANCH_A'}],
    message2: 'Branch B %1',
    args2: [{type: 'input_statement', name: 'BRANCH_B'}],
    previousStatement: null,
    nextStatement: null,
    colour: 290,
  },
]);
