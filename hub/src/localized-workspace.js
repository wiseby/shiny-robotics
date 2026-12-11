import * as Blockly from 'blockly';
import {getLanguage, setLanguage, t} from './i18n/index.js';
import {languages} from './i18n/languages.js';
import {toolbox} from './toolbox.js';
import {setupFunctions} from './blocks/functions.js';
import {restoreBlocks} from './serialization.js';

export function applyBlocklyMessages() {
  const {blockly} = languages.get(getLanguage());
  Blockly.setLocale(languages.get('en').blockly);
  Blockly.setLocale(blockly);
  const reference = languages.get('en').strings;
  for (const [group, prefix] of [['blocks', 'SHINY_'], ['toolbox', 'SHINY_TOOLBOX_']]) {
    for (const key of Object.keys(reference[group])) Blockly.Msg[prefix + key] = t(`${group}.${key}`);
  }
}

export function createWorkspace(container) {
  applyBlocklyMessages();
  try {
    const workspace = Blockly.inject(container, {
      toolbox,
      move: {scrollbars: true, drag: true, wheel: true},
      zoom: {controls: true, wheel: true, pinch: true},
    });
    setupFunctions(workspace);
    return workspace;
  } catch (error) {
    // Injection can append DOM before it returns a workspace to dispose.
    container.replaceChildren();
    throw error;
  }
}

export function snapshotWorkspace(workspace) {
  return {
    blocks: Blockly.serialization.workspaces.save(workspace),
    scale: workspace.scale,
    scrollX: workspace.scrollX,
    scrollY: workspace.scrollY,
    undo: snapshotHistory(workspace.getUndoStack()),
    redo: snapshotHistory(workspace.getRedoStack()),
  };
}

function snapshotHistory(stack) {
  try {
    return stack.map((event) => event.toJson());
  } catch (error) {
    console.warn('Could not save Blockly history:', error);
    return [];
  }
}

function restoreHistory(events, stack, workspace) {
  try {
    for (const event of events) stack.push(Blockly.Events.fromJson(event, workspace));
  } catch (error) {
    stack.length = 0;
    console.warn('Could not restore Blockly history:', error);
  }
}

export function restoreWorkspace(container, id, snapshot) {
  setLanguage(id);
  let workspace;
  Blockly.Events.disable();
  try {
    workspace = createWorkspace(container);
    restoreBlocks(workspace, snapshot.blocks);
    workspace.setScale(snapshot.scale);
    Blockly.svgResize(workspace);
    workspace.scroll(snapshot.scrollX, snapshot.scrollY);
    restoreHistory(snapshot.undo, workspace.getUndoStack(), workspace);
    restoreHistory(snapshot.redo, workspace.getRedoStack(), workspace);
    return workspace;
  } catch (error) {
    workspace?.dispose();
    throw error;
  } finally {
    Blockly.Events.enable();
  }
}
