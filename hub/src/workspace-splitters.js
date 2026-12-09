export function setupWorkspaceSplitters(preferences, savePreferences) {
  for (const handle of document.querySelectorAll('.splitter')) {
    const panel = document.getElementById(handle.getAttribute('aria-controls'));
    const isVertical = handle.getAttribute('aria-orientation') === 'vertical';
    const dimension = isVertical ? 'width' : 'height';
    const sizeProperty = isVertical ? '--sidebar-size' : '--messages-size';
    const preferenceKey = isVertical ? 'sidebarWidth' : 'messagesHeight';
    const coordinate = isVertical ? 'clientX' : 'clientY';
    const growKey = isVertical ? 'ArrowLeft' : 'ArrowUp';
    const shrinkKey = isVertical ? 'ArrowRight' : 'ArrowDown';
    let drag;
    const preferredSize = preferences[preferenceKey];
    if (Number.isFinite(preferredSize) && preferredSize > 0) {
      // CSS applies the limits for the current viewport.
      panel.style.setProperty(sizeProperty, `${preferredSize}px`);
    }

    const currentSize = () => panel.getBoundingClientRect()[dimension];

    function limits() {
      const style = getComputedStyle(panel);
      return [
        Math.ceil(parseFloat(style.getPropertyValue(`min-${dimension}`))),
        Math.floor(parseFloat(style.getPropertyValue(`max-${dimension}`))),
      ];
    }

    function resize(size) {
      const [min, max] = limits();
      const boundedSize = Math.max(min, Math.min(max, size));
      panel.style.setProperty(sizeProperty, `${boundedSize}px`);
      return boundedSize;
    }

    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || drag) return;
      handle.setPointerCapture(event.pointerId);
      drag = {pointerId: event.pointerId, coordinate: event[coordinate], size: currentSize()};
      handle.classList.add('dragging');
    });

    handle.addEventListener('pointermove', (event) => {
      if (drag?.pointerId !== event.pointerId) return;
      drag.preferredSize = resize(drag.size + drag.coordinate - event[coordinate]);
    });

    handle.addEventListener('lostpointercapture', (event) => {
      if (drag?.pointerId !== event.pointerId) return;
      if (drag.preferredSize !== undefined) {
        savePreferences({[preferenceKey]: drag.preferredSize});
      }
      drag = undefined;
      handle.classList.remove('dragging');
    });

    handle.addEventListener('keydown', (event) => {
      let size;
      switch (event.key) {
        case growKey: size = currentSize() + 16; break;
        case shrinkKey: size = currentSize() - 16; break;
        case 'Home': size = limits()[0]; break;
        case 'End': size = limits()[1]; break;
        default: return;
      }
      event.preventDefault();
      savePreferences({[preferenceKey]: resize(size)});
    });

    const observer = new ResizeObserver(() => {
      if (!handle.getClientRects().length) return;
      const [min, max] = limits();
      handle.setAttribute('aria-valuemin', min);
      handle.setAttribute('aria-valuemax', max);
      handle.setAttribute('aria-valuenow', Math.min(max, Math.round(currentSize())));
    });
    observer.observe(panel);
    observer.observe(handle.parentElement);
  }
}
