import * as Blockly from 'blockly';

const motor = {
  type: 'field_dropdown',
  name: 'MOTOR',
  options: [['Motor A', '0'], ['Motor B', '1']],
};

export const blocks = Blockly.common.createBlockDefinitionsFromJsonArray([
  {
    type: 'robot_motor_set_speed',
    message0: 'Set %1 speed to %2%%',
    args0: [
      motor,
      {type: 'field_number', name: 'SPEED', value: 60, min: 0, max: 100, precision: 1},
    ],
  },
  {type: 'robot_motor_forward', message0: 'Move %1 forward', args0: [motor]},
  {type: 'robot_motor_backward', message0: 'Move %1 backward', args0: [motor]},
  {type: 'robot_motor_stop', message0: 'Stop %1', args0: [motor]},
].map((definition) => ({
  ...definition,
  previousStatement: 'RobotStep',
  nextStatement: 'RobotStep',
  colour: 230,
})));
