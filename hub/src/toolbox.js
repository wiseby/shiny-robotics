export const toolbox = {
  kind: 'categoryToolbox',
  contents: [
    ['Hub', 195, ['hub_robot', 'hub_wait', 'hub_assign', 'hub_if', 'hub_repeat', 'hub_while']],
    ['Values', 25, [
      'hub_number', 'hub_boolean', 'hub_text', 'hub_variable',
      'hub_arithmetic', 'hub_compare', 'hub_logic', 'hub_not',
    ]],
    ['Robot tasks', 160, ['robot_task']],
    ['Motors', 230, [
      'robot_motor_set_speed',
      'robot_motor_forward',
      'robot_motor_backward',
      'robot_motor_stop',
      'robot_motor_set_speed_value',
      'robot_motor_move_value',
    ]],
    ['Timing', 45, ['robot_wait', 'robot_wait_value']],
    ['Control', 290, ['robot_parallel']],
  ].map(([name, colour, types]) => ({
    kind: 'category',
    name,
    colour,
    contents: types.map((type) => ({kind: 'block', type})),
  })),
};
