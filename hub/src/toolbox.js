export const toolbox = {
  kind: 'categoryToolbox',
  contents: [
    ['Tasks', 160, ['robot_task']],
    ['Motors', 230, [
      'robot_motor_set_speed',
      'robot_motor_forward',
      'robot_motor_backward',
      'robot_motor_stop',
    ]],
    ['Timing', 45, ['robot_wait']],
    ['Control', 290, ['robot_parallel']],
  ].map(([name, colour, types]) => ({
    kind: 'category',
    name,
    colour,
    contents: types.map((type) => ({kind: 'block', type})),
  })),
};
