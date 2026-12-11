import {functionCategory} from './blocks/functions.js';

export const toolbox = {
  kind: 'categoryToolbox',
  contents: [
    ['%{BKY_SHINY_TOOLBOX_HUB}', 195, ['hub_robot', 'hub_wait', 'hub_assign', 'hub_if', 'hub_repeat', 'hub_while']],
    ['%{BKY_SHINY_TOOLBOX_FUNCTIONS}', 265, functionCategory],
    ['%{BKY_SHINY_TOOLBOX_VALUES}', 25, [
      'hub_number', 'hub_boolean', 'hub_text', 'hub_variable',
      'hub_arithmetic', 'hub_compare', 'hub_logic', 'hub_not',
    ]],
    ['%{BKY_SHINY_TOOLBOX_TASKS}', 160, ['robot_task']],
    ['%{BKY_SHINY_TOOLBOX_MOTORS}', 230, [
      'robot_motor_set_speed',
      'robot_motor_forward',
      'robot_motor_backward',
      'robot_motor_stop',
      'robot_motor_set_speed_value',
      'robot_motor_move_value',
    ]],
    ['%{BKY_SHINY_TOOLBOX_TIMING}', 45, ['robot_wait', 'robot_wait_value']],
    ['%{BKY_SHINY_TOOLBOX_CONTROL}', 290, ['robot_parallel']],
  ].map(([name, colour, types]) => ({
    kind: 'category',
    name,
    colour,
    ...(Array.isArray(types)
      ? {contents: types.map((type) => ({kind: 'block', type}))}
      : {custom: types}),
  })),
};
