/**
 * @license
 * Copyright 2023 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import * as Blockly from 'blockly';
import {blocks as controlBlocks} from './blocks/control.js';
import {blocks as hubBlocks} from './blocks/hub.js';
import {blocks as motorBlocks} from './blocks/motors.js';
import {blocks as taskBlocks} from './blocks/tasks.js';
import {blocks as timingBlocks} from './blocks/timing.js';
import {workspaceToHubProgram} from './generators/hub-json.js';
import {setupGeneratedProgram} from './generated-program.js';
import {setupMessagesPanel} from './messages-panel.js';
import {setupExecutionPanel} from './execution-panel.js';
import {setupWorkspaceSplitters} from './workspace-splitters.js';
import {save, load} from './serialization.js';
import {toolbox} from './toolbox.js';
import {setupWorkspacePanels} from './workspace-panels.js';
import {loadWorkspacePreferences, saveWorkspacePreferences} from './workspace-preferences.js';
import './index.css';

Blockly.common.defineBlocks({...taskBlocks, ...motorBlocks, ...timingBlocks, ...controlBlocks, ...hubBlocks});

const workspace = Blockly.inject(document.getElementById('blocklyDiv'), {toolbox});
const programId = document.getElementById('program-id');
const feedback = document.getElementById('program-errors');
const storageStatus = document.getElementById('storage-status');
const showGeneratedProgram = setupGeneratedProgram();
const setRunProgram = setupExecutionPanel(setupMessagesPanel());
const workspacePreferences = loadWorkspacePreferences();
function updateWorkspacePreferences(changes) {
  Object.assign(workspacePreferences, changes);
  saveWorkspacePreferences(workspacePreferences);
}
setupWorkspacePanels(workspacePreferences, updateWorkspacePreferences);
setupWorkspaceSplitters(workspacePreferences, updateWorkspacePreferences);

try {
  programId.value = load(workspace) ?? programId.value;
} catch {
  storageStatus.textContent = 'The saved workspace could not be restored.';
}
updatePreview();

workspace.addChangeListener((event) => {
  const finishedDragging = event.type === Blockly.Events.BLOCK_DRAG && !event.isStart;
  if (workspace.isDragging() || (event.isUiEvent && !finishedDragging)) return;
  update();
});
programId.addEventListener('input', update);
new ResizeObserver(() => Blockly.svgResize(workspace)).observe(document.getElementById('blocklyDiv'));

function update() {
  try {
    save(workspace, programId.value);
    storageStatus.textContent = '';
  } catch {
    storageStatus.textContent = 'The workspace could not be saved in this browser.';
  }
  updatePreview();
}

function updatePreview() {
  try {
    const program = workspaceToHubProgram(workspace, programId.value);
    feedback.textContent = '';
    showGeneratedProgram(JSON.stringify(program, null, 2));
    setRunProgram(program);
  } catch (error) {
    showGeneratedProgram('');
    feedback.textContent = error.message;
    setRunProgram(null);
  }
}
