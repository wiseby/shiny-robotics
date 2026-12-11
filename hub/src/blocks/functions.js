import * as Blockly from 'blockly';
import {t} from '../i18n/index.js';

const colour = 265;
export const functionCategory = 'SHINY_FUNCTIONS';
export const definitionType = 'hub_function';
export const callType = 'hub_call';
export const robotDefinitionType = 'robot_function';
export const robotCallType = 'robot_call';
export const robotLocalSetType = 'robot_set_local';
export const robotLocalGetType = 'robot_get_local';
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

function definitionBlock(type, message, defaultName, stepCheck, help) {
  return {
    type, colour,
    message0: `%{BKY_SHINY_${message}} %1 %2`,
    args0: [
      {type: 'field_input', name: 'NAME', text: `%{BKY_SHINY_${defaultName}}`},
      {type: 'field_label', name: 'PARAMETERS', text: ''},
    ],
    message1: '%{BKY_SHINY_FUNCTION_BODY} %1',
    args1: [{type: 'input_statement', name: 'BODY', check: stepCheck}],
    mutator: 'hub_function_signature',
    tooltip: `%{BKY_SHINY_${help}}`,
  };
}

function callBlock(label, stepCheck) {
  return {
    init() {
      this.appendDummyInput('HEADER')
        .appendField(t(label))
        .appendField(new Blockly.FieldLabel(''), 'FUNCTION');
      this.setPreviousStatement(true, stepCheck);
      this.setNextStatement(true, stepCheck);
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
  };
}

export const blocks = {
  ...Blockly.common.createBlockDefinitionsFromJsonArray([
    definitionBlock(definitionType, 'DEFINE_FUNCTION', 'FUNCTION_DEFAULT', 'HubStep', 'DEFINE_FUNCTION_HELP'),
    definitionBlock(robotDefinitionType, 'DEFINE_ROBOT_FUNCTION', 'ROBOT_FUNCTION_DEFAULT', 'RobotStep',
      'DEFINE_ROBOT_FUNCTION_HELP'),
    {
      type: robotLocalSetType, colour,
      message0: '%{BKY_SHINY_ROBOT_SET_LOCAL}',
      args0: [
        {type: 'field_input', name: 'NAME', text: '%{BKY_SHINY_ROBOT_LOCAL_DEFAULT}'},
        {type: 'input_value', name: 'VALUE', check: 'HubValue'},
      ],
      inputsInline: true,
      previousStatement: 'RobotStep', nextStatement: 'RobotStep',
      tooltip: '%{BKY_SHINY_ROBOT_SET_LOCAL_HELP}',
    },
    {
      type: robotLocalGetType, colour,
      message0: '%{BKY_SHINY_ROBOT_GET_LOCAL}',
      args0: [{type: 'field_input', name: 'NAME', text: '%{BKY_SHINY_ROBOT_LOCAL_DEFAULT}'}],
      output: 'HubValue',
      tooltip: '%{BKY_SHINY_ROBOT_GET_LOCAL_HELP}',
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
  [callType]: callBlock('blocks.CALL_FUNCTION', 'HubStep'),
  [robotCallType]: callBlock('blocks.CALL_ROBOT_FUNCTION', 'RobotStep'),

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
      if ([callType, robotCallType].includes(block.type) && block.signature.functionId === oldId) {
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

function functionDefinitions(workspace, ordered = false) {
  return [definitionType, robotDefinitionType].flatMap((type) => workspace.getBlocksByType(type, ordered));
}

export function syncFunctions(workspace) {
  const definitions = functionDefinitions(workspace);
  Blockly.Events.disable();
  try {
    remapDuplicates(definitions);
    const byId = new Map(definitions.map((definition) => [definition.id, definition]));
    const calls = [callType, robotCallType].flatMap((type) => workspace.getBlocksByType(type, false));
    for (const block of calls) {
      const definition = byId.get(block.signature.functionId);
      const matches = definition && (definition.type === robotDefinitionType) === (block.type === robotCallType);
      if (matches) block.setSignature(signature(definition));
      block.setWarningText(matches ? null : t('validation.unknownFunction'));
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
    for (const type of [robotLocalSetType, robotLocalGetType]) {
      for (const block of workspace.getBlocksByType(type, false)) {
        const inScope = block.getRootBlock().type === robotDefinitionType;
        block.setWarningText(inScope ? null : t('validation.robotLocalScope'));
      }
    }
  } finally {
    Blockly.Events.enable();
  }
}

export function functionsFlyout(workspace) {
  return [
    {kind: 'block', type: definitionType},
    {kind: 'block', type: robotDefinitionType},
    {kind: 'block', type: robotLocalSetType},
    {kind: 'block', type: robotLocalGetType},
    ...functionDefinitions(workspace, true).flatMap((definition) => {
      const extraState = signature(definition);
      return [
        {kind: 'block', type: definition.type === robotDefinitionType ? robotCallType : callType, extraState},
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
