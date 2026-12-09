import {languages} from './languages.js';

const storageKey = 'shiny-robotics.language';
const fallback = 'en';
let language = fallback;

export function init() {
  let saved;
  try {
    saved = window.localStorage.getItem(storageKey);
  } catch {
    // The browser may deny access to local storage.
  }
  const browserLanguages = window.navigator.languages?.length
    ? window.navigator.languages : [window.navigator.language];
  const detected = browserLanguages.map((tag) => tag?.toLowerCase().split('-')[0]);
  setLanguage([saved, ...detected].find((id) => languages.has(id)) ?? fallback);
}

export function getLanguage() {
  return language;
}

export function setLanguage(id) {
  if (!languages.has(id)) return false;
  language = id;
  return true;
}

export function persistLanguage() {
  try {
    window.localStorage.setItem(storageKey, language);
  } catch {
    // The current selection still applies to this page.
  }
}

function lookup(id, key) {
  const [group, entry] = key.split('.');
  const strings = languages.get(id).strings;
  if (Object.hasOwn(strings, group) && Object.hasOwn(strings[group], entry)) {
    return strings[group][entry];
  }
}

export function t(key, params = {}, fallbackKey) {
  const message = lookup(language, key) ?? lookup(fallback, key);
  if (message === undefined) {
    if (fallbackKey) return t(fallbackKey, params);
    console.warn('Missing translation:', key);
    return key;
  }
  return message.replace(/\{(\w+)\}/g, (placeholder, name) =>
    Object.hasOwn(params, name) ? params[name] : placeholder);
}

export function translatePage() {
  document.documentElement.lang = language;
  for (const node of document.querySelectorAll('[data-i18n]')) {
    node.textContent = t(node.dataset.i18n);
  }
  for (const attribute of ['aria-label', 'title']) {
    const source = `data-i18n-${attribute}`;
    for (const node of document.querySelectorAll(`[${source}]`)) {
      node.setAttribute(attribute, t(node.getAttribute(source)));
    }
  }
}
