const presetPanels = {
  beginner: ['run-drawer'],
  student: ['run-drawer', 'messages-panel'],
  developer: ['run-drawer', 'messages-panel', 'generated-panel'],
};

export function setupWorkspacePanels(preferences, savePreferences) {
  const controls = document.getElementById('panel-controls');
  const preset = document.getElementById('workspace-preset');
  const sidebar = document.querySelector('.workspace-sidebar');
  const panels = Array.from(controls.querySelectorAll('input'), (checkbox) => ({
    checkbox,
    panel: document.getElementById(checkbox.getAttribute('aria-controls')),
  }));
  const sidebarPanels = panels.filter(({panel}) => sidebar.contains(panel));

  function updateVisibility() {
    for (const {checkbox, panel} of panels) {
      panel.hidden = !checkbox.checked;
    }
    sidebar.hidden = sidebarPanels.every(({panel}) => panel.hidden);
  }

  function applyPanels(visiblePanels) {
    for (const {checkbox, panel} of panels) {
      checkbox.checked = visiblePanels.includes(panel.id);
    }
    updateVisibility();
  }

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
