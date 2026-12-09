import * as Blockly from 'blockly';

const motor = {
  type: 'field_dropdown',
  name: 'MOTOR',
  options: [['%{BKY_SHINY_MOTOR_A}', '0'], ['%{BKY_SHINY_MOTOR_B}', '1']],
};

export const blocks = Blockly.common.createBlockDefinitionsFromJsonArray([
  {
    type: 'robot_motor_set_speed',
    tooltip: '%{BKY_SHINY_SPEED_HELP}',
    message0: '%{BKY_SHINY_SET_SPEED}',
    args0: [
      motor,
      {type: 'field_number', name: 'SPEED', value: 60, min: 0, max: 100, precision: 1},
    ],
  },
  {type: 'robot_motor_forward', message0: '%{BKY_SHINY_MOVE_FORWARD}', args0: [motor]},
  {type: 'robot_motor_backward', message0: '%{BKY_SHINY_MOVE_BACKWARD}', args0: [motor]},
  {type: 'robot_motor_stop', message0: '%{BKY_SHINY_STOP_MOTOR}', args0: [motor]},
].map((definition) => ({
  ...definition,
  previousStatement: 'RobotStep',
  nextStatement: 'RobotStep',
  colour: 230,
})));
