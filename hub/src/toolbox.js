/**
 * @license
 * Copyright 2023 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/*
This toolbox contains nearly every single built-in block that Blockly offers,
in addition to the custom block 'add_text' this sample app adds.
You probably don't need every single block, and should consider either rewriting
your toolbox from scratch, or carefully choosing whether you need each block
listed here.
*/

export const toolbox = {
  kind: 'categoryToolbox',
  contents: [
    {
      kind: 'category',
      name: 'Tasks',
      categorystyle: 'tasks_category',
      contents: [
        {
          kind: 'block',
          name: 'Task'
        }
      ],
    },
    {
      kind: 'category',
      name: 'Motors',
      categorystyle: 'motors_category',
      contents: [
        {
          kind: 'block',
          type: 'set_motor_speed'
        },
        {
          kind: 'block',
          type: 'move_motor_forward'
        },
        {
          kind: 'block',
          type: 'move_motor_backward'
        },
        {
          kind: 'block',
          type: 'stop_motor'
        },
      ],
    },
    {
      kind: 'category',
      name: 'Timing',
      categorystyle: 'timing_category',
      contents: [
        {
          kind: 'block',
          type: 'wait',
        }
      ],
    },
    {
      kind: 'category',
      name: 'Control',
      categorystyle: 'control_category',
      contents: [
        {
          kind: 'block',
          type: 'run_at_the_same_time',
        }
      ],
    },
  ],
};
