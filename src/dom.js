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
  // The Parcels project's settings cog: a ring in a toothed wheel.
  gear: 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  close: 'M6 6l12 12M18 6L6 18',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  pause: 'M9 5v14M15 5v14',
};

/** A line icon (stroke only; no SVG filters anywhere). */
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon', `icon-${name}`);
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
  // Escape closes only the top sheet (a question can sit over Settings).
  const onKey = (e) =>
    e.key === 'Escape' && [...document.querySelectorAll('.backdrop')].pop() === root && close();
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
  // Lined up with the button's right edge, unless that runs it off the left (a button on the left).
  if (pop.getBoundingClientRect().left < 8) {
    pop.style.right = '';
    pop.style.left = `${Math.max(8, r.left)}px`;
  }
  // Below the button, or above it when there isn't room below (e.g. your chip at the bottom).
  const height = pop.offsetHeight;
  if (r.bottom + 6 + height > window.innerHeight - 8 && r.top - 6 - height > 8)
    pop.style.bottom = `${window.innerHeight - r.top + 6}px`;
  else pop.style.top = `${r.bottom + 6}px`;
  return pop;
}

/**
 * Ask a question in a sheet: `text`, with a confirm button (`ok`, the primary action) and Cancel.
 * Resolves true if confirmed, false if cancelled or closed.
 */
export function ask(title, text, { ok = 'OK', danger = false } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const done = (yes) => {
      if (answered) return;
      answered = true;
      s.close();
      resolve(yes);
    };
    const s = sheet(
      title,
      h(
        'div',
        { class: 'dialog' },
        h('p', {}, text),
        h(
          'div',
          { class: 'obtns' },
          h('button', { type: 'button', onclick: () => done(false) }, 'Cancel'),
          h(
            'button',
            { type: 'button', class: `primary${danger ? ' danger' : ''}`, onclick: () => done(true) },
            ok,
          ),
        ),
      ),
      { onClose: () => done(false), cls: 'small' },
    );
    s.el.querySelector('.primary').focus();
  });
}

/** Tell the player something in a sheet, closed with OK (or ✕, the backdrop or Escape). */
export function tell(title, text) {
  const s = sheet(
    title,
    h(
      'div',
      { class: 'dialog' },
      h('p', {}, text),
      h(
        'div',
        { class: 'obtns' },
        h('button', { type: 'button', class: 'primary', onclick: () => s.close() }, 'OK'),
      ),
    ),
    { cls: 'small' },
  );
  s.el.querySelector('.primary').focus();
}
