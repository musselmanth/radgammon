// Small DOM helpers shared by the screens: element creation, icons, popovers and modal sheets.

/** Create an element: h('div', { class: 'x', onclick }, child, 'text', ...). Falsy children are skipped. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

const ICONS = {
  chat: 'M4 5h16v11H9l-5 4z',
  trophy: 'M7 4h10v4a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 13v4M8 20h8',
  menu: 'M5 12h.01M12 12h.01M19 12h.01',
  smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01',
  back: 'M15 5l-7 7 7 7',
  install: 'M12 3v11M7 10l5 5 5-5M5 20h14',
  fullscreen: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  fullscreenExit: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  gear: 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 13.6l1.6 1.2-1.8 3.1-1.9-.7a7 7 0 0 1-1.8 1l-.3 2h-3.6l-.3-2a7 7 0 0 1-1.8-1l-1.9.7-1.8-3.1 1.6-1.2a7 7 0 0 1 0-2.2L3 10.2l1.8-3.1 1.9.7a7 7 0 0 1 1.8-1l.3-2h3.6l.3 2a7 7 0 0 1 1.8 1l1.9-.7 1.8 3.1-1.6 1.2a7 7 0 0 1 0 2.2z',
  close: 'M6 6l12 12M18 6L6 18',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
};

/** A line icon (stroke only; no SVG filters anywhere). */
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

/**
 * A modal sheet over the screen with a title, content and a close button. Closes on the backdrop,
 * the close button or Escape. Returns { el, close }.
 */
export function sheet(title, content, { onClose, cls = '' } = {}) {
  const close = () => {
    root.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e) => e.key === 'Escape' && close();
  const root = h(
    'div',
    { class: 'backdrop', onclick: (e) => e.target === root && close() },
    h(
      'section',
      { class: `sheet ${cls}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h(
        'header',
        {},
        h('h2', {}, title),
        h('button', { class: 'iconbtn', 'aria-label': 'Close', onclick: close }, icon('close')),
      ),
      content,
    ),
  );
  document.addEventListener('keydown', onKey);
  document.body.append(root);
  return { el: root, close };
}

/**
 * Toggle a popover menu under `anchor` (or over it, near the bottom of the screen) holding
 * `content()`. Clicking outside or picking an item closes it. Returns the open popover, or null
 * when it was just closed.
 */
export function popover(anchor, content) {
  const open = document.querySelector('.popover');
  open?._close();
  if (open?._anchor === anchor) return null;
  const pop = h('div', { class: 'popover', role: 'menu' }, content());
  const r = anchor.getBoundingClientRect();
  pop.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
  const outside = (e) => !pop.contains(e.target) && !anchor.contains(e.target) && pop._close();
  pop._anchor = anchor;
  pop._close = () => {
    pop.remove();
    document.removeEventListener('pointerdown', outside, true);
  };
  pop.addEventListener('click', (e) => e.target.closest('button:not(.keep)') && pop._close());
  document.addEventListener('pointerdown', outside, true);
  document.body.append(pop);
  // Below the button, or above it when there isn't room below (e.g. your chip at the bottom).
  const height = pop.offsetHeight;
  if (r.bottom + 6 + height > window.innerHeight - 8 && r.top - 6 - height > 8)
    pop.style.bottom = `${window.innerHeight - r.top + 6}px`;
  else pop.style.top = `${r.bottom + 6}px`;
  return pop;
}
