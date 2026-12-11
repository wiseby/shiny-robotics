import * as Blockly from 'blockly';
import {t} from '../i18n/index.js';

const colour = 265;
export const functionCategory = 'SHINY_FUNCTIONS';
export const definitionType = 'hub_function';
export const callType = 'hub_call';
export const parameterType = 'hub_parameter';
export const argumentInput = (id) => `ARG_${id}`;

const signatureMutator = {
  saveExtraState() {
    return {owner: this.duplicateOf ?? this.id, parameters: this.parameters};
  },

  loadExtraState({owner, parameters}) {
    this.duplicateOf = owner === this.id ? null : owner;
    this.setParameters(parameters);
  },

  decompose(workspace) {
    const list = workspace.newBlock('hub_parameter_list');
    list.initSvg();
    let connection = list.getInput('PARAMETERS').connection;
    for (const {id, name} of this.parameters) {
      const row = workspace.newBlock('hub_parameter_row');
      row.initSvg();
      row.parameterId = id;
      row.setFieldValue(name, 'NAME');
      connection.connect(row.previousConnection);
      connection = row.nextConnection;
    }
    return list;
  },

  compose(list) {
    const parameters = [];
    for (let row = list.getInputTargetBlock('PARAMETERS'); row; row = row.getNextBlock()) {
      if (row.isInsertionMarker()) continue;
      row.parameterId ??= Blockly.utils.idGenerator.genUid();
      parameters.push({id: row.parameterId, name: row.getFieldValue('NAME')});
    }
    this.setParameters(parameters);
  },

  setParameters(parameters) {
    this.parameters = parameters;
    this.setFieldValue(parameters.map(({name}) => name).join(', '), 'PARAMETERS');
  },
};

Blockly.Extensions.registerMutator('hub_function_signature', signatureMutator, function () {
  this.parameters = [];
  this.duplicateOf = null;
}, ['hub_parameter_row']);

export const blocks = {
  ...Blockly.common.createBlockDefinitionsFromJsonArray([
    {
      type: definitionType, colour,
      message0: '%{BKY_SHINY_DEFINE_FUNCTION} %1 %2',
      args0: [
        {type: 'field_input', name: 'NAME', text: '%{BKY_SHINY_FUNCTION_DEFAULT}'},
        {type: 'field_label', name: 'PARAMETERS', text: ''},
      ],
      message1: '%{BKY_SHINY_FUNCTION_BODY} %1',
      args1: [{type: 'input_statement', name: 'BODY', check: 'HubStep'}],
      mutator: 'hub_function_signature',
      tooltip: '%{BKY_SHINY_DEFINE_FUNCTION_HELP}',
    },
    {
      type: 'hub_parameter_list', colour,
      message0: '%{BKY_SHINY_PARAMETERS} %1',
      args0: [{type: 'input_statement', name: 'PARAMETERS', check: 'HubParameterRow'}],
      enableContextMenu: false,
    },
    {
      type: 'hub_parameter_row', colour,
      message0: '%{BKY_SHINY_PARAMETER} %1',
      args0: [{type: 'field_input', name: 'NAME', text: '%{BKY_SHINY_PARAMETER_DEFAULT}'}],
      previousStatement: 'HubParameterRow', nextStatement: 'HubParameterRow',
      enableContextMenu: false,
    },
  ]),

  [callType]: {
    init() {
      this.appendDummyInput('HEADER')
        .appendField(t('blocks.CALL_FUNCTION'))
        .appendField(new Blockly.FieldLabel(''), 'FUNCTION');
      this.setPreviousStatement(true, 'HubStep');
      this.setNextStatement(true, 'HubStep');
      this.setColour(colour);
      this.signature = {functionId: '', name: '', parameters: []};
    },

    saveExtraState() {
      return this.signature;
    },

    loadExtraState(signature) {
      this.setSignature(signature);
    },

    setSignature(signature) {
      const inputs = new Set(signature.parameters.map(({id}) => argumentInput(id)));
      for (const {id} of this.signature.parameters) {
        const input = argumentInput(id);
        if (!inputs.has(input)) this.removeInput(input);
      }
      for (const {id, name} of signature.parameters) {
        const input = argumentInput(id);
        if (!this.getInput(input)) {
          this.appendValueInput(input).setCheck('HubValue')
            .appendField(new Blockly.FieldLabel(name), input);
        }
        this.setFieldValue(name, input);
      }
      signature.parameters.forEach(({id}, index) => {
        const input = argumentInput(id);
        const current = this.inputList[index + 1].name;
        if (input !== current) this.moveInputBefore(input, current);
      });
      this.setFieldValue(signature.name, 'FUNCTION');
      this.signature = signature;
    },
  },

  [parameterType]: {
    init() {
      this.appendDummyInput()
        .appendField(t('blocks.PARAMETER'))
        .appendField(new Blockly.FieldLabel(''), 'PARAMETER');
      this.setOutput(true, 'HubValue');
      this.setColour(colour);
      this.setTooltip(t('blocks.PARAMETER_HELP'));
      this.reference = {functionId: '', parameterId: '', name: ''};
    },

    saveExtraState() {
      return this.reference;
    },

    loadExtraState(reference) {
      this.reference = reference;
      const {name, functionName} = reference;
      this.setFieldValue(this.isInFlyout && functionName ? `${name} (${functionName})` : name, 'PARAMETER');
    },
  },
};

function signature(definition) {
  return {
    functionId: definition.id,
    name: definition.getFieldValue('NAME'),
    parameters: definition.parameters,
  };
}

function remapDuplicates(definitions) {
  for (const definition of definitions) {
    const oldId = definition.duplicateOf;
    if (!oldId) continue;

    const ids = new Map(definition.parameters.map(({id}) => [id, `${definition.id}:${id}`]));
    for (const block of definition.getDescendants(false)) {
      if (block.type === parameterType && block.reference.functionId === oldId) {
        block.loadExtraState({...block.reference, functionId: definition.id,
          parameterId: ids.get(block.reference.parameterId) ?? block.reference.parameterId});
      }
      if (block.type === callType && block.signature.functionId === oldId) {
        // Preserve connected inputs while changing the copied call's parameter IDs.
        block.signature = {...block.signature, functionId: definition.id};
        const connections = new Map(block.signature.parameters.map(({id}) =>
          [id, block.getInput(argumentInput(id)).connection.targetConnection]));
        const parameters = block.signature.parameters.map((parameter) =>
          ({...parameter, id: ids.get(parameter.id) ?? parameter.id}));
        block.setSignature({...block.signature, parameters});
        for (const [id, connection] of connections) {
          if (connection && ids.has(id)) block.getInput(argumentInput(ids.get(id))).connection.connect(connection);
        }
      }
    }
    definition.setParameters(definition.parameters.map(({id, name}) => ({id: ids.get(id), name})));
    definition.duplicateOf = null;
  }
}

export function syncFunctions(workspace) {
  const definitions = workspace.getBlocksByType(definitionType, false);
  Blockly.Events.disable();
  try {
    remapDuplicates(definitions);
    const byId = new Map(definitions.map((definition) => [definition.id, definition]));
    for (const block of workspace.getBlocksByType(callType, false)) {
      const definition = byId.get(block.signature.functionId);
      if (definition) block.setSignature(signature(definition));
      block.setWarningText(definition ? null : t('validation.unknownFunction'));
    }

    for (const block of workspace.getBlocksByType(parameterType, false)) {
      const {functionId, parameterId} = block.reference;
      const definition = byId.get(functionId);
      const parameter = definition?.parameters.find(({id}) => id === parameterId);
      if (parameter) {
        block.loadExtraState({...block.reference, name: parameter.name, functionName: definition.getFieldValue('NAME')});
        block.setWarningText(block.getRootBlock().id === functionId ? null : t('validation.parameterScope'));
      } else {
        block.setWarningText(t('validation.unknownParameter', {name: block.reference.name}));
      }
    }
  } finally {
    Blockly.Events.enable();
  }
}

export function functionsFlyout(workspace) {
  return [
    {kind: 'block', type: definitionType},
    ...workspace.getBlocksByType(definitionType, true).flatMap((definition) => {
      const extraState = signature(definition);
      return [
        {kind: 'block', type: callType, extraState},
        ...extraState.parameters.map(({id, name}) => ({
          kind: 'block', type: parameterType,
          extraState: {functionId: definition.id, functionName: extraState.name, parameterId: id, name},
        })),
      ];
    }),
  ];
}

export function setupFunctions(workspace) {
  workspace.registerToolboxCategoryCallback(functionCategory, functionsFlyout);
  let flyoutState;
  workspace.addChangeListener((event) => {
    const finishedDragging = event.type === Blockly.Events.BLOCK_DRAG && !event.isStart;
    if (workspace.isDragging() || (event.isUiEvent && !finishedDragging)) return;
    syncFunctions(workspace);
    const nextState = JSON.stringify(functionsFlyout(workspace));
    if (nextState !== flyoutState) {
      flyoutState = nextState;
      const toolbox = workspace.getToolbox();
      if (toolbox?.getSelectedItem()?.getContents() === functionCategory) toolbox.refreshSelection();
    }
  });
}
