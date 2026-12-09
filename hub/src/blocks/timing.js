import * as Blockly from 'blockly';

export const blocks = Blockly.common.createBlockDefinitionsFromJsonArray([
  {
    type: 'robot_wait',
    message0: '%{BKY_SHINY_WAIT}',
    args0: [{
      type: 'field_number',
      name: 'SECONDS',
      value: 2,
      min: 0,
      max: Math.floor(Number.MAX_SAFE_INTEGER / 1000),
      precision: 1,
    }],
    previousStatement: 'RobotStep',
    nextStatement: 'RobotStep',
    colour: 45,
  },
]);
