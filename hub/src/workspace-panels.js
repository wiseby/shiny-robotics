export function setupWorkspacePanels() {
  const controls = document.getElementById('panel-controls');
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

  controls.addEventListener('change', updateVisibility);
  updateVisibility();
}
