/**
 * @license
 * Copyright 2023 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import * as Blockly from 'blockly';
import {blocks as controlBlocks} from './blocks/control.js';
import {blocks as hubBlocks} from './blocks/hub.js';
import {blocks as functionBlocks, syncFunctions} from './blocks/functions.js';
import {blocks as motorBlocks} from './blocks/motors.js';
import {blocks as taskBlocks} from './blocks/tasks.js';
import {blocks as timingBlocks} from './blocks/timing.js';
import {workspaceToHubProgram} from './generators/hub-json.js';
import {setupGeneratedProgram} from './generated-program.js';
import {setupMessagesPanel} from './messages-panel.js';
import {setupExecutionPanel} from './execution-panel.js';
import {init, getLanguage, persistLanguage, t, translatePage} from './i18n/index.js';
import {languages} from './i18n/languages.js';
import {createWorkspace, restoreWorkspace, snapshotWorkspace} from './localized-workspace.js';
import {setupWorkspaceSplitters} from './workspace-splitters.js';
import {save, load} from './serialization.js';
import {setupWorkspacePanels} from './workspace-panels.js';
import {loadWorkspacePreferences, saveWorkspacePreferences} from './workspace-preferences.js';
import './index.css';

init();
translatePage();
Blockly.common.defineBlocks({
  ...taskBlocks, ...motorBlocks, ...timingBlocks, ...controlBlocks, ...hubBlocks, ...functionBlocks,
});

const container = document.getElementById('blocklyDiv');
let workspace = createWorkspace(container);
const programId = document.getElementById('program-id');
const feedback = document.getElementById('program-errors');
const storageStatus = document.getElementById('storage-status');
const language = document.getElementById('language');
const languageError = document.getElementById('language-error');
for (const [id, {name}] of languages) {
  const option = new Option(name, id);
  option.lang = id;
  language.add(option);
}
language.value = getLanguage();

const generated = setupGeneratedProgram();
const messages = setupMessagesPanel();
const execution = setupExecutionPanel(messages, (active) => { language.disabled = active; });
const workspacePreferences = loadWorkspacePreferences();
function updateWorkspacePreferences(changes) {
  Object.assign(workspacePreferences, changes);
  saveWorkspacePreferences(workspacePreferences);
}
setupWorkspacePanels(workspacePreferences, updateWorkspacePreferences);
setupWorkspaceSplitters(workspacePreferences, updateWorkspacePreferences);

let storageStatusKey;
try {
  programId.value = load(workspace) ?? programId.value;
  syncFunctions(workspace);
} catch {
  storageStatusKey = 'workspace.restoreFailed';
  renderStorageStatus();
}
updatePreview();
workspace.addChangeListener(workspaceChanged);
programId.addEventListener('input', update);
new ResizeObserver(() => {
  if (workspace) Blockly.svgResize(workspace);
}).observe(container);

language.addEventListener('change', () => {
  const previous = getLanguage();
  const next = language.value;
  language.value = previous;
  if (language.disabled || !languages.has(next) || previous === next || workspace?.isDragging()) return;

  languageError.hidden = true;
  try {
    const snapshot = snapshotWorkspace(workspace);
    workspace.dispose();
    workspace = null;
    try {
      workspace = restoreWorkspace(container, next, snapshot);
    } catch (error) {
      workspace = restoreWorkspace(container, previous, snapshot);
      throw error;
    } finally {
      workspace?.addChangeListener(workspaceChanged);
    }
    persistLanguage();
  } catch (error) {
    console.error('Could not change language:', error);
    languageError.textContent = t(workspace ? 'settings.switchFailed' : 'settings.restoreFailed');
    languageError.hidden = false;
  }
  language.value = getLanguage();
  translatePage();
  renderStorageStatus();
  generated.translate();
  updatePreview();
});

function workspaceChanged(event) {
  const finishedDragging = event.type === Blockly.Events.BLOCK_DRAG && !event.isStart;
  if (workspace.isDragging() || (event.isUiEvent && !finishedDragging)) return;
  update();
}

function renderStorageStatus() {
  storageStatus.textContent = storageStatusKey ? t(storageStatusKey) : '';
}

function update() {
  if (!workspace) return;
  try {
    save(workspace, programId.value);
    storageStatusKey = undefined;
  } catch {
    storageStatusKey = 'workspace.saveFailed';
  }
  renderStorageStatus();
  updatePreview();
}

function updatePreview() {
  if (!workspace) {
    generated.show('');
    execution.setProgram(null);
    return;
  }
  try {
    const program = workspaceToHubProgram(workspace, programId.value);
    feedback.textContent = '';
    generated.show(JSON.stringify(program, null, 2));
    execution.setProgram(program);
  } catch (error) {
    generated.show('');
    feedback.textContent = error.message;
    execution.setProgram(null);
  }
}
