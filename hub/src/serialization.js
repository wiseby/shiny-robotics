/**
 * @license
 * Copyright 2023 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import * as Blockly from 'blockly';
import {syncFunctions} from './blocks/functions.js';

const storageKey = 'shinyRoboticsHubWorkspaceV1';
const legacyKey = 'shinyRoboticsWorkspace';

export function save(workspace, programId) {
  const blocks = Blockly.serialization.workspaces.save(workspace);
  window.localStorage.setItem(storageKey, JSON.stringify({programId, blocks}));
}

export function load(workspace) {
  const saved = window.localStorage.getItem(storageKey);
  const legacy = saved === null ? window.localStorage.getItem(legacyKey) : null;
  if (saved === null && legacy === null) return;

  const {blocks, programId} = saved === null
    ? {blocks: JSON.parse(legacy), programId: 'my-first-program'}
    : JSON.parse(saved);

  restoreBlocks(workspace, blocks, legacy !== null);
  if (legacy !== null) save(workspace, programId);
  return programId;
}

export function restoreBlocks(workspace, blocks, legacy = false) {
  Blockly.Events.disable();
  try {
    Blockly.serialization.workspaces.load(blocks, workspace, {recordUndo: false});
    if (legacy) wrapLegacyTasks(workspace);
    syncFunctions(workspace);
  } finally {
    Blockly.Events.enable();
  }
}

function wrapLegacyTasks(workspace) {
  const tasks = workspace.getTopBlocks(true).filter((block) => block.type === 'robot_task');
  if (tasks.length === 0) return;

  const position = tasks[0].getRelativeToSurfaceXY();
  const container = workspace.newBlock('hub_robot');
  container.initSvg();
  container.render();
  container.moveBy(position.x, position.y);
  let connection = container.getInput('TASKS').connection;
  for (const task of tasks) {
    connection.connect(task.previousConnection);
    connection = task.nextConnection;
  }
}
