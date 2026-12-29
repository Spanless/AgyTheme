// The chosen block of the conversation list and of the settings list follows the hand (see "motion" in base.css).
// The app marks the new row only when it has loaded it, up to a second after the click and with a frozen page right after.
// Until then data-classic-next names the row that was pressed, and data-classic-past the one that is still chosen.
const LISTS = '[data-testid="conversation-list-sidebar"], [data-testid="settings-sidebar"] > :is(nav, .overflow-y-auto)';
const ROWS = '[data-testid="conversation-row-sidebar"], [data-testid="settings-sidebar"] button[data-testid^="settings-nav-item-"]';
const CHOSEN = '[data-testid="conversation-row-sidebar"][data-selected="true"], [data-testid="settings-sidebar"] button[data-testid^="settings-nav-item-"]:is([aria-current="page"], [aria-selected="true"], [data-selected="true"])';
const PATIENCE = 4000; // ms after the release, then the block goes back to the row that is really chosen

const doc = ctx.root.ownerDocument;
const win = doc.defaultView;
const pressed = new Set(); // rows whose choice may still arrive
let list = null;
let row = null;
let watch = null;
let timer = 0;

function drop() {
  win.clearTimeout(timer);
  if (watch) watch.disconnect();
  if (list) for (const el of list.querySelectorAll('[data-classic-past]')) el.removeAttribute('data-classic-past');
  if (row) row.removeAttribute('data-classic-next');
  pressed.clear();
  list = row = watch = null;
}

// Nobody touches the list any more, so the block has to be told to slide back.
function giveUp() {
  const box = list;
  box.setAttribute('data-classic-back', '');
  drop();
  win.setTimeout(() => box.removeAttribute('data-classic-back'), 50);
}

function check() {
  const chosen = list.querySelector(CHOSEN);
  // An earlier click may arrive while a later one is still on its way.
  if (chosen && (chosen === row || (!chosen.hasAttribute('data-classic-past') && !pressed.has(chosen)))) return drop();
  for (const el of list.querySelectorAll('[data-classic-past]')) if (el !== chosen) el.removeAttribute('data-classic-past');
  if (chosen) chosen.setAttribute('data-classic-past', '');
}

function down(e) {
  if (e.button || !e.isPrimary || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !(e.target instanceof win.Element)) return;
  const next = e.target.closest(ROWS);
  const box = next && next.closest(LISTS);
  if (!box) return;
  const own = e.target.closest('button, input, textarea');
  if (own && own !== next) return; // the buttons in a row do not choose it
  const chosen = box.querySelector(CHOSEN);
  if (!chosen || chosen === next || win.matchMedia('(prefers-reduced-motion: reduce)').matches) return drop();
  if (box !== list) drop();
  win.clearTimeout(timer);
  if (row) row.removeAttribute('data-classic-next');
  list = box;
  row = next;
  pressed.add(row);
  chosen.setAttribute('data-classic-past', '');
  row.setAttribute('data-classic-next', '');
  if (!watch) {
    watch = new win.MutationObserver(check);
    watch.observe(list, { subtree: true, attributeFilter: ['data-selected', 'aria-current', 'aria-selected'] });
  }
}

function up(e) {
  if (!row) return;
  const over = doc.elementFromPoint(e.clientX, e.clientY);
  if (e.type === 'pointercancel' || !over || !row.contains(over)) return drop();
  win.clearTimeout(timer);
  timer = win.setTimeout(giveUp, PATIENCE);
}

const events = { pointerdown: down, pointerup: up, pointercancel: up };

return {
  mount() {
    if (!ctx.isPluginFrame) for (const type in events) doc.addEventListener(type, events[type], { capture: true, passive: true });
  },
  update() {},
  unmount() {
    for (const type in events) doc.removeEventListener(type, events[type], true);
    drop();
  }
};
