/**
 * @license
 * Copyright 2023 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import * as Blockly from 'blockly';
import {blocks as controlBlocks} from './blocks/control.js';
import {blocks as motorBlocks} from './blocks/motors.js';
import {blocks as taskBlocks} from './blocks/tasks.js';
import {blocks as timingBlocks} from './blocks/timing.js';
import {workspaceToProgram} from './generators/program-json.js';
import {save, load} from './serialization.js';
import {toolbox} from './toolbox.js';
import {validateProgram} from './validation/program.js';
import {validateWorkspace} from './validation/workspace.js';
import './index.css';

Blockly.common.defineBlocks({...taskBlocks, ...motorBlocks, ...timingBlocks, ...controlBlocks});

const workspace = Blockly.inject(document.getElementById('blocklyDiv'), {toolbox});
const output = document.getElementById('program-output');
const feedback = document.getElementById('program-errors');

load(workspace);
updatePreview();

workspace.addChangeListener((event) => {
  const finishedDragging = event.type === Blockly.Events.BLOCK_DRAG && !event.isStart;
  if (workspace.isDragging() || (event.isUiEvent && !finishedDragging)) return;
  save(workspace);
  updatePreview();
});

function updatePreview() {
  const workspaceResult = validateWorkspace(workspace);
  if (!workspaceResult.valid) {
    showErrors(workspaceResult.errors);
    return;
  }

  const program = workspaceToProgram(workspace);
  const programResult = validateProgram(program);
  if (!programResult.valid) {
    showErrors(programResult.errors);
    return;
  }

  feedback.textContent = '';
  output.textContent = JSON.stringify(program, null, 2);
}

function showErrors(errors) {
  output.textContent = '';
  feedback.textContent = errors.map(({path, message}) => path ? `${path}: ${message}` : message).join('\n');
}
