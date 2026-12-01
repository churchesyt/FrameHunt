export function gestures(stage, target, options = {}) {
  const points = new Map();
  let x = 0, y = 0, scale = 1, lastTap = 0, timer, tapTimer, start, moved, pinched;
  const doubleTapWindow = 320;
  const draw = () => { target().style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')'; };
  const distance = () => {
    const [a, b] = points.values();
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  stage.addEventListener('contextmenu', event => event.preventDefault());
  stage.addEventListener('pointerdown', event => {
    if (event.button !== 0 || options.disabled?.() || points.size >= 2) return;
    const point = { x: event.clientX, y: event.clientY };
    stage.setPointerCapture(event.pointerId);
    points.set(event.pointerId, point);
    clearTimeout(timer);
    clearTimeout(tapTimer);
    if (points.size === 2) { pinched = true; moved = true; return; }
    start = point;
    moved = false;
    pinched = false;
    timer = setTimeout(() => {
      moved = true;
      options.hold?.();
    }, 550);
  });
  stage.addEventListener('pointermove', event => {
    const old = points.get(event.pointerId);
    if (!old) return;
    const before = points.size === 2 ? distance() : 0;
    const point = { x: event.clientX, y: event.clientY };
    points.set(event.pointerId, point);
    if (Math.hypot(point.x - start.x, point.y - start.y) > 7) {
      moved = true;
      clearTimeout(timer);
    }
    if (before > 1) scale = Math.max(1, Math.min(8, scale * distance() / before));
    else if (scale > 1 && moved) {
      x += point.x - old.x;
      y += point.y - old.y;
    } else if (moved && !pinched) options.scrub?.((point.x - old.x) / stage.clientWidth);
    if (scale === 1) x = y = 0;
    draw();
  });
  const end = event => {
    if (!points.delete(event.pointerId)) return;
    clearTimeout(timer);
    if (!moved && event.type === 'pointerup') {
      const now = performance.now();
      if (options.double && lastTap && now - lastTap < doubleTapWindow) {
        options.double?.(event.clientX < stage.getBoundingClientRect().left + stage.clientWidth / 2 ? -10 : 10);
        lastTap = 0;
      } else {
        lastTap = now;
        if (options.tap) tapTimer = setTimeout(() => {
          lastTap = 0;
          options.tap();
        }, options.double ? doubleTapWindow : 0);
      }
    } else {
      lastTap = 0;
    }
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('lostpointercapture', end);
  stage.addEventListener('wheel', event => {
    if (options.disabled?.()) return;
    event.preventDefault();
    scale = Math.max(1, Math.min(8, scale * Math.exp(-event.deltaY / 450)));
    if (scale === 1) x = y = 0;
    draw();
  }, { passive: false });
  return () => {
    clearTimeout(tapTimer);
    lastTap = 0;
    x = y = 0;
    scale = 1;
    draw();
  };
}
