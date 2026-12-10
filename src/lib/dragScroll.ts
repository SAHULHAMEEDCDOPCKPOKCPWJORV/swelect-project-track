// Click-and-drag sideways scrolling for wide areas (Project Storage columns, Master Schedule, Gantt chart,
// wide tables): hold the left mouse button on an empty part of the area and move the mouse; the area slides
// with it. Works the same everywhere, without each page wiring it up.
//  - Middle (wheel) button: press and hold the wheel anywhere on a wide area, even over cells or buttons, and
//    move the mouse: the area slides sideways and the page (or a tall area) moves up and down. A plain middle
//    click still opens links in a new tab.
//  - Mouse only (touchpads and touch screens already swipe).
//  - Never starts on something you click or type in: buttons, links, inputs, selects, editable cells, labels.
//  - A plain click (moving less than 5 px) is untouched, so cells and bars still open as before.
//  - After a real drag, the click that the browser fires at the end is swallowed (nothing opens by accident).
//  - Areas that also scroll up/down (Master Schedule) move both ways.
//  - The pointer shows an open hand over any part that can be dragged, so it is easy to find.
//  - Mark any element with data-no-drag-scroll to opt it out.

const SKIP = 'input, textarea, select, button, a, label, option, [contenteditable=""], [contenteditable="true"], [role="button"], [role="slider"], [draggable="true"], [data-no-drag-scroll]';
const THRESHOLD = 5; // px of movement before a press becomes a drag

function scrollableX(el: HTMLElement) {
  if (el.scrollWidth <= el.clientWidth + 1) return false;
  const o = getComputedStyle(el).overflowX;
  return o === 'auto' || o === 'scroll';
}

function scrollableY(el: HTMLElement) {
  if (el.scrollHeight <= el.clientHeight + 1) return false;
  const o = getComputedStyle(el).overflowY;
  return o === 'auto' || o === 'scroll';
}

/** The nearest area under the pointer that can scroll sideways, or null. */
function findArea(target: EventTarget | null): HTMLElement | null {
  let el = target instanceof Element ? (target as HTMLElement) : null;
  while (el && el !== document.body && el !== document.documentElement) {
    if (el instanceof HTMLElement && scrollableX(el)) return el;
    el = el.parentElement;
  }
  return null;
}

/** Turns drag-to-scroll on for the whole page. Returns a function that turns it off again. */
export function enableDragScroll(): () => void {
  let area: HTMLElement | null = null;
  let yArea: HTMLElement | null = null; // what moves up/down: the area itself, or (middle button) the page
  let startX = 0, startY = 0, left = 0, top = 0, dragging = false, button = 0;

  const onDown = (e: MouseEvent) => {
    if ((e.button !== 0 && e.button !== 1) || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const t = e.target as Element | null;
    if (!t) return;
    if (e.button === 0 && t.closest(SKIP)) return; // left button: never on things you click or type in
    const found = findArea(t);
    if (!found) return;
    area = found; button = e.button;
    if (button === 1) e.preventDefault(); // middle button: no browser auto-scroll icon or paste
    yArea = scrollableY(found) ? found : button === 1 ? ((document.scrollingElement as HTMLElement | null) ?? document.documentElement) : null;
    startX = e.clientX; startY = e.clientY;
    left = found.scrollLeft; top = yArea?.scrollTop ?? 0;
    dragging = false;
  };

  // Open-hand pointer over draggable parts (checked once per new element under the pointer).
  let hoverTarget: EventTarget | null = null;
  const hint = (e: MouseEvent) => {
    if (e.target === hoverTarget) return;
    hoverTarget = e.target;
    const t = e.target as Element | null;
    const can = !!t && !t.closest(SKIP) && !!findArea(t);
    document.body.classList.toggle('drag-can', can);
  };

  const onMove = (e: MouseEvent) => {
    if (!area) { if (!e.buttons) hint(e); return; }
    if (!(e.buttons & (button === 1 ? 4 : 1))) { stop(); return; } // button released outside the window
    const dx = e.clientX - startX, dy = e.clientY - startY;
    if (!dragging) {
      if (Math.abs(dx) < THRESHOLD && Math.abs(dy) < THRESHOLD) return;
      dragging = true;
      document.body.classList.add('drag-scrolling');
      window.getSelection()?.removeAllRanges();
    }
    e.preventDefault();
    area.scrollLeft = left - dx;
    if (yArea) yArea.scrollTop = top - dy;
  };

  const swallowClick = (e: MouseEvent) => { e.stopPropagation(); e.preventDefault(); };
  const stop = () => {
    if (dragging) {
      document.body.classList.remove('drag-scrolling');
      // the click that follows this mouse-up must not open or select anything (middle: no new tab)
      const type = button === 1 ? 'auxclick' : 'click';
      window.addEventListener(type, swallowClick, { capture: true, once: true });
      setTimeout(() => window.removeEventListener(type, swallowClick, { capture: true }), 0);
    }
    area = null; yArea = null; dragging = false;
  };
  const onDragStart = (e: DragEvent) => { if (area) e.preventDefault(); }; // no "ghost image" drag of text or images

  window.addEventListener('mousedown', onDown);
  window.addEventListener('mousemove', onMove, { passive: false });
  window.addEventListener('mouseup', stop);
  window.addEventListener('dragstart', onDragStart);
  window.addEventListener('blur', stop);
  return () => {
    stop();
    document.body.classList.remove('drag-can');
    window.removeEventListener('mousedown', onDown);
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', stop);
    window.removeEventListener('dragstart', onDragStart);
    window.removeEventListener('blur', stop);
  };
}
