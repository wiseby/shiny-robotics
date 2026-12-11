const presetPanels = {
  beginner: ['run-drawer'],
  student: ['run-drawer', 'messages-panel'],
  developer: ['run-drawer', 'messages-panel', 'generated-panel'],
};

export function setupWorkspacePanels(preferences, savePreferences) {
  const controls = document.getElementById('panel-controls');
  const preset = document.getElementById('workspace-preset');
  const focusButton = document.getElementById('focus-mode');
  const viewMenu = document.getElementById('view-menu');
  const headerMenus = document.querySelectorAll('header details.view-menu');
  const viewFocusButton = document.getElementById('view-focus-mode');
  const sidebar = document.querySelector('.workspace-sidebar');
  const panels = Array.from(controls.querySelectorAll('input'), (checkbox) => ({
    checkbox,
    panel: document.getElementById(checkbox.getAttribute('aria-controls')),
  }));
  const sidebarPanels = panels.filter(({panel}) => sidebar.contains(panel));
  let focused = false;

  function dismissOutsideMenus(event) {
    for (const menu of headerMenus) {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    }
  }

  // Blockly can stop pointer events before they reach the document's bubble phase.
  document.addEventListener('pointerdown', dismissOutsideMenus, {capture: true});
  document.addEventListener('click', dismissOutsideMenus, {capture: true});

  function updateVisibility() {
    for (const {checkbox, panel} of panels) {
      panel.hidden = focused || !checkbox.checked;
    }
    sidebar.hidden = sidebarPanels.every(({panel}) => panel.hidden);
  }

  function applyPanels(visiblePanels) {
    for (const {checkbox, panel} of panels) {
      checkbox.checked = visiblePanels.includes(panel.id);
    }
    updateVisibility();
  }

  function setFocusMode(enabled) {
    focused = enabled;
    focusButton.setAttribute('aria-pressed', String(focused));
    viewFocusButton.setAttribute('aria-pressed', String(focused));
    updateVisibility();
  }

  focusButton.addEventListener('click', () => setFocusMode(!focused));
  viewFocusButton.addEventListener('click', () => {
    setFocusMode(!focused);
    viewMenu.open = false;
    focusButton.focus();
  });
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.repeat || event.isComposing) return;
    const shortcut = event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey &&
      event.key.toLowerCase() === 'f';
    if (shortcut || (focused && event.key === 'Escape')) {
      event.preventDefault();
      setFocusMode(shortcut ? !focused : false);
    }
  });

  controls.addEventListener('change', () => {
    preset.value = 'custom';
    updateVisibility();
    const visiblePanels = panels.filter(({checkbox}) => checkbox.checked).map(({panel}) => panel.id);
    savePreferences({preset: 'custom', visiblePanels});
  });
  preset.addEventListener('change', () => {
    if (!Object.hasOwn(presetPanels, preset.value)) return;
    applyPanels(presetPanels[preset.value]);
    savePreferences({preset: preset.value, visiblePanels: undefined});
  });

  const {preset: savedPreset, visiblePanels} = preferences;
  if (savedPreset === 'custom' && Array.isArray(visiblePanels) &&
      visiblePanels.every((id) => panels.some(({panel}) => panel.id === id))) {
    preset.value = 'custom';
    applyPanels(visiblePanels);
  } else {
    preset.value = Object.hasOwn(presetPanels, savedPreset) ? savedPreset : 'beginner';
    applyPanels(presetPanels[preset.value]);
  }
}
