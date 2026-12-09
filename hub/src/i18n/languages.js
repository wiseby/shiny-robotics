import * as blocklyEn from 'blockly/msg/en';
import * as blocklySv from 'blockly/msg/sv';
import en from './locales/en.js';
import sv from './locales/sv.js';

export const languages = new Map([
  ['en', {name: 'English', strings: en, blockly: blocklyEn}],
  ['sv', {name: 'Svenska', strings: sv, blockly: blocklySv}],
]);
