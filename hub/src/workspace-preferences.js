const storageKey = 'shiny-robotics.workspace-layout';
const version = 1;

export function loadWorkspacePreferences() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey));
    if (saved?.version === version) return saved;
  } catch {
    // Missing or unavailable storage falls back to the default layout.
  }
  return {};
}

export function saveWorkspacePreferences(preferences) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify({...preferences, version}));
  } catch {
    // The layout remains usable for the current page.
  }
}
