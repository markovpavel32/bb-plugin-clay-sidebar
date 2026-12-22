import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useBbContext,
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import type { HiddenThreads } from "./spaces-server";
import type { bbSidebarRpcContract as rpcContract } from "./contract";

const STYLE_ID = "clay-sidebar-scope-hide";
const HIDDEN_ATTR = "data-space-hidden";
/** The whole hiding mechanism: one rule, written once, never rewritten. */
const HIDDEN_CSS = `[${HIDDEN_ATTR}="1"]{display:none!important}`;
/** Safety net only; DOM switcher + server scope-changed carry real changes. */
const FALLBACK_MS = 60_000;
/** Coalesce a burst of server/section events into one read. */
const REALTIME_DEBOUNCE_MS = 120;
/** The sidebar's row anchors carry the thread id (see bb-sidebar ThreadCard). */
const ROW_ATTR = "data-sidebar-thread-id";
const ROW_SELECTOR = `a[${ROW_ATTR}]`;
const PROJECT_SECTION_SELECTOR = "section[data-drag-visual][aria-label]";
const PROJECT_LABEL_SUFFIX = " project";
const SWITCHER_SELECTOR = `[data-testid="spaces-switcher"]`;
/**
 * The host's sidebar column. Everything this plugin marks — thread rows, project
 * headings and the space switcher — lives inside it; the chat transcript, panels
 * and dialogs do not. Gating observer records on it is what keeps a streaming
 * message from paying a subtree scan for every node it inserts.
 */
const SIDEBAR_ROOT_SELECTOR = '[data-sidebar="sidebar"]';

const LOAD_TIMEOUT_MS = 8_000;
const LIST_SELECTOR = "[data-bb-sidebar-root] > [data-list-motion-scroller]";
const LOADING_CSS = `
@keyframes clay-sidebar-scope-pulse { 50% { opacity: .48 } }
[data-space-skeleton] {
  flex: 1 1 0%; min-height: 0; overflow: hidden; padding: 8px 14px;
  color: var(--clay-skeleton-ink, var(--clay-meta, var(--muted-foreground, currentColor)));
}
[data-space-skeleton] + [data-list-motion-scroller] { display: none !important }
[data-space-skeleton] i {
  display: flex; align-items: center; gap: 10px; height: 34px;
}
[data-space-skeleton] i::before, [data-space-skeleton] i::after {
  content: ""; height: 10px; border-radius: 6px;
  background: currentColor; opacity: .19;
}
[data-space-skeleton] i::before { width: 10px }
[data-space-skeleton] i::after { width: 66% }
[data-space-skeleton] i:nth-child(3n)::after { width: 48% }
[data-space-skeleton] i:nth-child(3n+2)::after { width: 79% }
[data-space-skeleton] i:nth-child(6n+1) { margin-top: 6px }
[data-space-skeleton] i:nth-child(6n+1)::before { display: none }
[data-space-skeleton] i:nth-child(6n+1)::after { width: 31%; opacity: .27 }
@media (prefers-reduced-motion: no-preference) {
  [data-space-skeleton] { animation: clay-sidebar-scope-pulse 1.4s ease-in-out infinite }
}
`;

// Spaces publishes its change only after the server round trip. Capture the
// selection first, including the portalled dropdown linked to its trigger.
function selectedSpace(event: MouseEvent): string | undefined {
  if (!(event.target instanceof Element)) return;
  const item = event.target.closest('[role="menuitemradio"]');
  if (item) {
    if (item.getAttribute("aria-checked") !== "false") return;
    const menu = item.closest('[role="menu"]');
    if (!menu) return;
    const trigger = [...document.querySelectorAll(SWITCHER_SELECTOR)].find(
      (el) => (menu.id && el.getAttribute("aria-controls") === menu.id) ||
        (el.id && menu.getAttribute("aria-labelledby") === el.id),
    );
    if (!trigger) return;
    return item.querySelector("span.truncate")?.textContent?.trim();
  }
  const button = event.target.closest(`${SWITCHER_SELECTOR}[role="toolbar"] button`);
  if (!button || button.hasAttribute("aria-current")) return;
  const label = button.getAttribute("aria-label");
  if (!label || label === "Edit Spaces…") return;
  return label.replace(/ \((?:⌃ ⌥|Ctrl \+ Alt \+) \d\)$/, "");
}

function startSkeleton(name: string) {
  const list = document.querySelector(LIST_SELECTOR);
  if (!list) return null;
  const node = document.createElement("div");
  node.setAttribute("data-space-skeleton", "");
  node.setAttribute("role", "status");
  node.setAttribute("aria-label", "Загрузка тредов");
  for (let i = 0; i < 36; i++) node.append(document.createElement("i"));
  list.before(node);
  return { name, node };
}

// Clay adds branch and host to the selected compact row. Both remain in
// its details tooltip. Keep the title under the pointer when selection moves.
const CLAY_ROOT = '[data-bb-sidebar-root][data-clay-hybrid="true"]';
const SWITCH_ATTR = "data-scope-switching";
const STABLE_ROWS_CSS = `
${CLAY_ROOT}[${SWITCH_ATTR}] [data-clay-row] {
  transition-property: none !important;
}
${CLAY_ROOT} [data-clay-row][data-clay-current="true"] .bb-clay-copy {
  padding-block: 0 !important;
}
${CLAY_ROOT} [data-clay-row] [data-clay-current-meta] {
  display: none !important;
}
${CLAY_ROOT}[${SWITCH_ATTR}] [data-list-motion-scroller] :is(ul > li, section) {
  transform: none !important;
  opacity: 1 !important;
}
`;

// Marking a thread read can move it to another shelf in a later commit.
// Suppress Clay's translate/fade keyframes during navigation only. Leave
// background transitions, drag previews and unrelated status icons alone.
function sidebarSelection() {
  let root: Element | null = null;
  let timer: number | undefined;
  function reset() {
    window.clearTimeout(timer);
    root?.removeAttribute(SWITCH_ATTR);
    root = null;
  }
  function begin() {
    reset();
    root = document.querySelector(CLAY_ROOT);
    if (!root) return;
    root.setAttribute(SWITCH_ATTR, "");
    // Cover two 150 ms list animations, including a frame for layout.
    timer = window.setTimeout(reset, 350);
  }
  return { begin, reset };
}

const MOTION_CSS = `
@keyframes scope-dots {
  0%, 100% { clip-path: inset(0 66% 0 0) }
  33% { clip-path: inset(0 33% 0 0) }
  66% { clip-path: inset(0) }
}
@media (prefers-reduced-motion: no-preference) {
  ${CLAY_ROOT} .bb-clay-status[data-clay-state="running"][data-clay-status="runtime"] {
    animation: none;
  }
  ${CLAY_ROOT} .bb-clay-status[data-clay-state="running"][data-clay-status="runtime"] svg {
    display: none; animation: none;
  }
  ${CLAY_ROOT} .bb-clay-status[data-clay-state="running"][data-clay-status="runtime"]::after {
    content: ""; display: block; flex: none; width: 15px; height: 15px;
    background: radial-gradient(circle, currentColor 1.65px, transparent 2px) 0 center / 5px 5px repeat-x;
    animation: scope-dots 1.2s steps(1, end) infinite;
  }
}
`;

// Clay already animates reorders within one list. React remounts a row
// between lists, so only bridge those moves, keyed by thread id.
function sidebarMotion() {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  type Spot = { group: Element; x: number; y: number; row: HTMLElement };
  let positions = new Map<string, Spot>();
  let frame = 0;
  let foldFrame = 0;
  const moves = new Set<Animation>();
  const folds = new Map<HTMLElement, Animation>();

  function stopMoves() {
    for (const move of moves) move.cancel();
    moves.clear();
  }

  function measure() {
    frame = 0;
    const root = document.querySelector(CLAY_ROOT);
    const list = root?.querySelector<HTMLElement>("[data-list-motion-scroller]");
    if (!root || !list || reduced.matches || document.hidden || root.querySelector("[data-space-skeleton]")) {
      positions.clear();
      return;
    }
    const next = new Map<string, Spot>();
    const bounds = list.getBoundingClientRect();
    const scroll = list.scrollTop;
    for (const link of list.querySelectorAll<HTMLAnchorElement>("a[data-sidebar-thread-id][data-sidebar-thread-shortcut-target]")) {
      const row = link.closest<HTMLElement>("[data-clay-row]");
      const group = row?.closest("ul");
      const id = link.dataset.sidebarThreadId;
      if (!id || !row || !group) continue;
      const rect = row.getBoundingClientRect();
      if (!rect.height || rect.bottom < bounds.top || rect.top > bounds.bottom) continue;
      next.set(id, { row, group, x: rect.left, y: rect.top + scroll });
    }
    const previous = positions;
    positions = next;
    if (root.hasAttribute(SWITCH_ATTR) || folds.size || foldFrame || moves.size) return;
    const changed = [...next].filter(([id, spot]) => {
      const old = previous.get(id);
      return old && old.group !== spot.group && old.group.isConnected && !old.row.isConnected;
    });
    if (changed.length > 6) return;
    for (const [id, spot] of changed) {
      const old = previous.get(id)!;
      const dy = old.y - spot.y;
      if (Math.abs(dy) > bounds.height || (dy === 0 && old.x === spot.x)) continue;
      const move = spot.row.animate(
        [{ translate: `${old.x - spot.x}px ${dy}px` }, { translate: "0px 0px" }],
        { duration: 190, easing: "cubic-bezier(.2,.7,.25,1)" },
      );
      moves.add(move);
      move.onfinish = move.oncancel = () => moves.delete(move);
    }
  }

  function schedule() {
    if (!frame && !reduced.matches) frame = requestAnimationFrame(measure);
  }

  function toggle(event: MouseEvent) {
    if (!(event.target instanceof Element) || reduced.matches) return;
    const button = event.target.closest(`${CLAY_ROOT} section[data-drag-visual] button[data-reorder-key][aria-expanded]`);
    const branch = button?.closest("section")?.querySelector<HTMLElement>(":scope > ul.bb-clay-branch");
    if (!button || !branch) return;
    const before = branch.getBoundingClientRect().height;
    const expanded = button.getAttribute("aria-expanded");
    folds.get(branch)?.cancel();
    cancelAnimationFrame(foldFrame);
    foldFrame = requestAnimationFrame(() => {
      foldFrame = 0;
      if (!branch.isConnected || expanded === button.getAttribute("aria-expanded") || reduced.matches) return;
      const after = branch.getBoundingClientRect().height;
      if (before === after) return;
      const fold = branch.animate(
        [{ height: before + "px", overflow: "clip" }, { height: after + "px", overflow: "clip" }],
        { duration: 170, easing: "cubic-bezier(.2,.7,.3,1)" },
      );
      folds.set(branch, fold);
      fold.onfinish = fold.oncancel = () => {
        if (folds.get(branch) === fold) folds.delete(branch);
        schedule();
      };
    });
  }

  function reset() {
    stopMoves();
    cancelAnimationFrame(foldFrame);
    foldFrame = 0;
    for (const fold of folds.values()) {
      fold.onfinish = fold.oncancel = null;
      fold.cancel();
    }
    folds.clear();
    positions.clear();
  }
  document.addEventListener("click", toggle, true);
  reduced.addEventListener("change", reset);
  schedule();
  return { schedule, stopMoves, dispose() {
    document.removeEventListener("click", toggle, true);
    reduced.removeEventListener("change", reset);
    cancelAnimationFrame(frame);
    reset();
  }};
}

const ACTIVITY_CSS = `
[data-scope-activity] {
  display: inline-flex; align-items: center; gap: 9px;
  margin-inline: 5px 2px; flex: none; font: 600 12px/1.3 system-ui;
  font-variant-numeric: tabular-nums; color: var(--tree-ink, currentColor);
}
[data-scope-activity] span { display: inline-flex; align-items: center; gap: 3px }
[data-scope-activity] b { font-size: 15px; line-height: 1 }
[data-scope-activity] [data-zero] { opacity: .46 }
[data-scope-activity] span:nth-child(1) b { font-size: 11px; color: light-dark(#387552, #a6c4a0) }
[data-scope-activity] span:nth-child(2) b { color: light-dark(#a54c20, #ffae79) }
[data-scope-activity] span:nth-child(3) b { color: light-dark(#456995, #a5c9f5) }
${CLAY_ROOT}:has([data-space-skeleton]) [data-scope-activity] { visibility: hidden }
${CLAY_ROOT} .bb-clay-status[data-clay-state="question"] {
  border-radius: 50%; background: color-mix(in srgb, currentColor 14%, transparent);
}
@keyframes scope-working { 50% { opacity: .52 } }
@keyframes scope-check { from { stroke-dashoffset: 24 } to { stroke-dashoffset: 0 } }
@keyframes scope-alert { 50% { transform: scale(1.16) } }
@keyframes scope-new { from { opacity: .55 } }
@media (prefers-reduced-motion: no-preference) {
  ${CLAY_ROOT} .bb-clay-status[data-clay-state="running"] {
    animation: scope-working 2.6s ease-in-out infinite;
  }
  ${CLAY_ROOT} .bb-clay-status[data-clay-state="question"] svg {
    animation: scope-alert 440ms ease-out 2;
  }
  ${CLAY_ROOT} .bb-clay-status[data-clay-state="done"][data-clay-status="unread-success"] path {
    stroke-dasharray: 24; animation: scope-check 260ms ease-out;
  }
  ${CLAY_ROOT} [data-clay-unread="true"] .bb-clay-title {
    animation: scope-new 240ms ease-out;
  }
  ${CLAY_ROOT} .bb-clay-end :is(.bb-clay-more, .bb-clay-archive, .bb-clay-time) {
    transition: opacity 90ms ease-out;
  }
}
`;

// Count the displayed list, not the global store. A thread can appear
// both in the attention queue and in its project.
function watchActivity() {
  const selector = 'button[aria-haspopup="grid"][aria-label^="Project scope:"]';
  const labels = ["В работе", "Ждут ответа", "Непрочитанные результаты"];
  let frame = 0;
  function update() {
    frame = 0;
    for (const root of document.querySelectorAll(CLAY_ROOT)) {
      const button = root.querySelector(selector);
      if (!button) continue;
      let bar = root.querySelector<HTMLElement>("[data-scope-activity]");
      if (!bar) {
        bar = document.createElement("span");
        bar.dataset.scopeActivity = "";
        bar.setAttribute("role", "img");
        for (const glyph of ["●", "?", "✓"]) {
          const item = document.createElement("span");
          const icon = document.createElement("b");
          icon.textContent = glyph;
          item.append(icon, document.createTextNode(""));
          bar.append(item);
        }
        // Inside the flex label, before the chevron and reset control.
        button.lastElementChild?.before(bar);
      }
      const ids = new Set<string>();
      const counts = [0, 0, 0];
      for (const mark of root.querySelectorAll<HTMLElement>('.bb-clay-status:is([data-clay-state="question"],[data-clay-state="running"],[data-clay-status="unread-success"])')) {
        if (mark.closest('[data-space-hidden="1"],[hidden]') ||
            mark.dataset.clayState === "error" || mark.dataset.clayState === "limit" ||
            mark.dataset.clayState === "scheduled") continue;
        const row = mark.closest("[data-clay-row],li");
        const link = row?.querySelector("a[data-sidebar-thread-id],a[data-child-thread-id]");
        const id = link?.getAttribute(ROW_ATTR) ?? link?.getAttribute("data-child-thread-id");
        if (!id || ids.has(id)) continue;
        ids.add(id);
        const state = mark.dataset.clayState;
        counts[state === "question" ? 1 : state === "running" ? 0 : 2]++;
      }
      const title = "В раскрытых списках · " + labels.map((label, i) => label + " " + counts[i]).join(" · ");
      if (bar.title === title) continue;
      bar.title = title;
      bar.setAttribute("aria-label", title);
      Array.from(bar.children).forEach((item, i) => {
        item.lastChild!.nodeValue = String(counts[i]);
        item.toggleAttribute("data-zero", !counts[i]);
      });
    }
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  schedule();
  return { schedule, dispose() {
    cancelAnimationFrame(frame);
    document.querySelectorAll("[data-scope-activity]").forEach(el => el.remove());
  }};
}

function watchThreadSwitches(currentId: () => string | null) {
  const selection = sidebarSelection();
  let pending: { id: string; style: HTMLStyleElement; timer: number } | undefined;

  function finishSelection() {
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pending.style.remove();
    pending = undefined;
  }

  // Clay may move a row between shelves. Follow its id without changing
  // React-owned attributes or the actual navigation target.
  function previewSelection(id: string) {
    finishSelection();
    const row = `${CLAY_ROOT} [data-clay-row]`;
    const target = `${row}:has(> a[${ROW_ATTR}="${CSS.escape(id)}"])`;
    const style = document.createElement("style");
    style.textContent = `
      ${row}[data-clay-current] { background-color: transparent !important }
      ${row}[data-clay-current]::before { content: none !important }
      ${target} {
        background-color: var(--clay-touch-selected, var(--tree-current)) !important;
        border-radius: 7px;
      }
      @media (hover: hover) and (pointer: fine) {
        ${target}::before {
          content: ""; position: absolute; pointer-events: none; inset: 5px auto 5px 0;
          width: 3px; border-radius: 3px; background: var(--tree-mark); z-index: 1;
        }
      }`;
    document.head.append(style);
    pending = { id, style, timer: window.setTimeout(finishSelection, LOAD_TIMEOUT_MS) };
  }

  function onClick(event: MouseEvent) {
    if (event.button !== 0 || event.detail > 1 || event.metaKey || event.ctrlKey ||
        event.altKey || event.shiftKey || !(event.target instanceof Element)) return;
    const link = event.target.closest(`${SIDEBAR_ROOT_SELECTOR} ${ROW_SELECTOR}`);
    const id = link?.getAttribute(ROW_ATTR);
    if (!link || !id || link.getAttribute("target") === "_blank") return;
    if (id === currentId()) return finishSelection();
    selection.begin();
    previewSelection(id);
  }

  document.addEventListener("pointerdown", selection.reset, true);
  document.addEventListener("click", onClick, true);
  return {
    onRowChange: (row: Element) => {
      selection.begin();
      if (pending && row.querySelector(ROW_SELECTOR)?.getAttribute(ROW_ATTR) === pending.id) finishSelection();
    },
    onRoute: (id: string | null) => {
      if (!id || id === pending?.id) finishSelection();
    },
    dispose: () => {
      finishSelection();
      selection.reset();
      document.removeEventListener("pointerdown", selection.reset, true);
      document.removeEventListener("click", onClick, true);
    },
  };
}

/** What must be hidden right now, derived from one RPC answer. */
type Desired = {
  threadIds: Set<string>;
  projectNames: Set<string>;
};

const EMPTY_DESIRED: Desired = {
  threadIds: new Set(),
  projectNames: new Set(),
};

function desiredFrom(
  state: HiddenThreads | null,
  activeThreadId: string | null,
): Desired {
  if (state === null || !state.active) return EMPTY_DESIRED;
  const threadIds = new Set(state.hiddenThreadIds);
  // The routed thread stays: it is the conversation on screen.
  if (activeThreadId !== null) threadIds.delete(activeThreadId);
  // Project-grouped mode also draws a heading per project; hide it so the
  // hidden project does not leave an empty group with a count behind. A kept
  // personal thread would sit inside that heading, so keep the heading too.
  const kept = new Set<string>();
  if (
    activeThreadId !== null &&
    state.personalThreadIds.includes(activeThreadId)
  ) {
    for (const name of state.personalProjectNames) kept.add(name);
  }
  const projectNames = new Set(
    state.hiddenProjectNames.filter((name) => !kept.has(name)),
  );
  return { threadIds, projectNames };
}

/** Ensure the single static rule exists. */
function ensureStyle(): void {
  const css = HIDDEN_CSS + LOADING_CSS + STABLE_ROWS_CSS + ACTIVITY_CSS + MOTION_CSS;
  const head = document.head;
  if (head === null) return;
  let node = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (node === null) {
    node = document.createElement("style");
    node.id = STYLE_ID;
    node.setAttribute("data-bb-plugin", "clay-sidebar-scope");
    node.textContent = css;
    head.append(node);
    return;
  }
  if (node.textContent !== css) node.textContent = css;
}

function removeStyle(): void {
  document.getElementById(STYLE_ID)?.remove();
}

/**
 * Elements currently carrying the attribute. Kept across passes so a pass only
 * touches rows whose visibility actually flipped.
 */
const marked = new Set<Element>();

/** Apply the desired set, touching only elements that changed. */
function setMarked(desired: Set<Element>): void {
  for (const el of marked) {
    // Detached marks would otherwise live on as a leak of removed rows.
    if (desired.has(el) && el.isConnected) continue;
    el.removeAttribute(HIDDEN_ATTR);
    marked.delete(el);
  }
  for (const el of desired) {
    if (marked.has(el)) continue;
    el.setAttribute(HIDDEN_ATTR, "1");
    marked.add(el);
  }
}

/** The row an anchor belongs to: its `<li>`, or the anchor itself if unwrapped. */
function rowOf(anchor: Element): Element {
  return anchor.closest("li") ?? anchor;
}

/** True when this anchor's thread is hidden right now. */
function rowIsHidden(anchor: Element, desired: Desired): boolean {
  const id = anchor.getAttribute(ROW_ATTR);
  return id !== null && desired.threadIds.has(id);
}

/** True when this project heading belongs to a hidden project. */
function sectionIsHidden(section: Element, desired: Desired): boolean {
  const label = section.getAttribute("aria-label");
  if (label === null || !label.endsWith(PROJECT_LABEL_SUFFIX)) return false;
  return desired.projectNames.has(label.slice(0, -PROJECT_LABEL_SUFFIX.length));
}

/**
 * Full pass: recompute every mark from the live DOM. Used on mount, on a state
 * or route change, and when the sidebar draws or recycles rows.
 */
function syncAll(desired: Desired): void {
  const wanted = new Set<Element>();
  if (desired.threadIds.size > 0) {
    // One pass over the rows the sidebar drew, instead of asking the engine to
    // evaluate one `:has()` rule per hidden thread.
    for (const anchor of document.querySelectorAll(ROW_SELECTOR)) {
      if (rowIsHidden(anchor, desired)) wanted.add(rowOf(anchor));
    }
  }
  if (desired.projectNames.size > 0) {
    for (const section of document.querySelectorAll(PROJECT_SECTION_SELECTOR)) {
      if (sectionIsHidden(section, desired)) wanted.add(section);
    }
  }
  setMarked(wanted);
}

/** Drop every mark, e.g. on unmount when the plugin is disabled. */
function unmarkAll(): void {
  setMarked(new Set());
}

/**
 * Sidebar columns, resolved once and re-resolved when the shell replaces them or
 * mounts another one.
 */
let sidebarRoots: readonly Element[] = [];

function currentSidebarRoots(): readonly Element[] {
  if (
    sidebarRoots.length > 0 &&
    sidebarRoots.every((root) => root.isConnected)
  ) {
    return sidebarRoots;
  }
  sidebarRoots = [...document.querySelectorAll(SIDEBAR_ROOT_SELECTOR)];
  return sidebarRoots;
}

/** True when the mutation happened inside a sidebar column. */
function inSidebar(roots: readonly Element[], node: Node): boolean {
  for (const root of roots) {
    if (root.contains(node)) return true;
  }
  return false;
}

/** Does this subtree contain (or equal) something this plugin marks? */
function touchesContract(node: Node): boolean {
  if (!(node instanceof Element)) return false;
  return (
    node.matches(ROW_SELECTOR) ||
    node.matches(PROJECT_SECTION_SELECTOR) ||
    node.querySelector(ROW_SELECTOR) !== null ||
    node.querySelector(PROJECT_SECTION_SELECTOR) !== null
  );
}

/** Does this subtree add or remove a project section or the space switcher? */
function touchesProjectSection(node: Node): boolean {
  if (!(node instanceof Element)) return false;
  return (
    node.matches(PROJECT_SECTION_SELECTOR) ||
    node.querySelector(PROJECT_SECTION_SELECTOR) !== null
  );
}

function touchesSwitcher(node: Node): boolean {
  if (!(node instanceof Element)) return false;
  return (
    node.matches(SWITCHER_SELECTOR) ||
    node.closest(SWITCHER_SELECTOR) !== null ||
    node.querySelector(SWITCHER_SELECTOR) !== null
  );
}

function touchesSwitcherAncestors(node: Node): boolean {
  return node instanceof Element && node.closest(SWITCHER_SELECTOR) !== null;
}

function pruneDetachedMarks(): void {
  for (const el of marked) {
    if (el.isConnected) continue;
    el.removeAttribute(HIDDEN_ATTR);
    marked.delete(el);
  }
}

/**
 * Snapshot of `spaces`'s own switcher DOM so a space switch triggers an
 * immediate refresh even though `spaces`'s `bb.realtime` channel is isolated
 * to the `spaces` plugin.
 */
function readSwitcherSignature(): string {
  const el = document.querySelector(SWITCHER_SELECTOR);
  if (el === null) return "";
  const active = el.querySelector('[aria-current="page"]');
  const activeLabel = active?.getAttribute("aria-label") ?? "";
  return `${el.getAttribute("aria-label") ?? ""}|${activeLabel}|${el.childElementCount}`;
}

/** Mounted app-wide as an overlay; renders no UI of its own. */
export function SpaceScopeOverlay() {
  const rpc = useRpc<typeof rpcContract>();
  // The client is read through a ref so a re-render cannot re-run the effects
  // below: those own the read cadence.
  const rpcRef = useRef(rpc);
  rpcRef.current = rpc;
  // Route-reactive: bb re-renders this overlay when the open thread changes, so
  // the kept row follows navigation without waiting for the next read.
  const { threadId } = useBbContext();
  const threadRef = useRef(threadId);
  const transition = useRef<ReturnType<typeof watchThreadSwitches> | null>(null);
  useEffect(() => {
    const watcher = watchThreadSwitches(() => threadRef.current);
    transition.current = watcher;
    return () => {
      watcher.dispose();
      transition.current = null;
    };
  }, []);
  useEffect(() => {
    if (threadRef.current === threadId) return;
    threadRef.current = threadId;
    transition.current?.onRoute(threadId);
  }, [threadId]);

  const [state, setState] = useState<HiddenThreads | null>(null);
  const mountedRef = useRef(true);
  const inFlight = useRef(false);
  const refreshQueued = useRef(false);
  const refreshEpoch = useRef(0);
  const desired = useMemo(
    () => desiredFrom(state, threadId),
    [state, threadId],
  );
  // The mutation observer reads the current answer without re-subscribing.
  const desiredRef = useRef(desired);
  desiredRef.current = desired;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loading = useRef<ReturnType<typeof startSkeleton>>(null);
  const timeout = useRef<number | undefined>(undefined);
  const stopLoading = useCallback(() => {
    window.clearTimeout(timeout.current);
    loading.current?.node.remove();
    loading.current = null;
  }, []);

  useEffect(() => {
    const onSelect = (event: MouseEvent) => {
      const name = selectedSpace(event);
      if (!name) return;
      stopLoading();
      loading.current = startSkeleton(name);
      // A rejected switch in the other plugin produces no scope event.
      if (loading.current) timeout.current = window.setTimeout(stopLoading, LOAD_TIMEOUT_MS);
    };
    document.addEventListener("click", onSelect, true);
    return () => {
      document.removeEventListener("click", onSelect, true);
      stopLoading();
    };
  }, [stopLoading]);

  const refresh = useCallback(() => {
    const requestEpoch = ++refreshEpoch.current;
    if (inFlight.current) {
      refreshQueued.current = true;
      return;
    }
    inFlight.current = true;
    const pending = loading.current;
    rpcRef.current.call("hidden_threads_get").then(
      (next) => {
        inFlight.current = false;
        if (!mountedRef.current) return;
        const superseded =
          refreshQueued.current || requestEpoch !== refreshEpoch.current;
        if (!superseded) {
          setState(next);
          return;
        }
        refreshQueued.current = false;
        refresh();
      },
      (cause: unknown) => {
        inFlight.current = false;
        if (!mountedRef.current) return;
        const superseded =
          refreshQueued.current || requestEpoch !== refreshEpoch.current;
        if (!superseded) {
          // A failed read must not leave stale hidings in place.
          if (loading.current === pending) stopLoading();
          setState(null);
          console.warn("[clay-sidebar-scope] hidden_threads_get failed", cause);
          return;
        }
        refreshQueued.current = false;
        refresh();
      },
    );
  }, [stopLoading]);

  // A burst of thread/section changes would otherwise be one RPC per update.
  const pendingRefresh = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshSoon = useCallback(() => {
    if (pendingRefresh.current !== null) clearTimeout(pendingRefresh.current);
    pendingRefresh.current = setTimeout(() => {
      pendingRefresh.current = null;
      refresh();
    }, REALTIME_DEBOUNCE_MS);
  }, [refresh]);

  const refreshNow = useCallback(() => {
    if (pendingRefresh.current !== null) {
      clearTimeout(pendingRefresh.current);
      pendingRefresh.current = null;
    }
    refresh();
  }, [refresh]);

  // Own server realtime signal for thread/project/setting changes.
  useRealtime("scope-changed", refreshSoon);

  // Read on mount, then only on realtime signals. The one timer left is a rare
  // catch-up that skips hidden tabs entirely.
  useEffect(() => {
    refresh();
    const fallback = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, FALLBACK_MS);
    return () => {
      clearInterval(fallback);
      if (pendingRefresh.current !== null) {
        clearTimeout(pendingRefresh.current);
        pendingRefresh.current = null;
      }
    };
  }, [refresh]);

  // Ephemeral signals are lost while the connection is down; a return to
  // `connected` is the one moment the answer may have drifted unnoticed.
  const connection = useRealtimeConnectionState();
  const wasConnected = useRef(connection === "connected");
  useEffect(() => {
    const reconnected = connection === "connected" && !wasConnected.current;
    wasConnected.current = connection === "connected";
    if (reconnected) refresh();
  }, [connection, refresh]);

  // Rows and headings are drawn and recycled by React, so the marks follow the
  // DOM: a pass runs on the next frame after a mutation that can involve them.
  // Also watches `spaces-switcher` and project section mount/unmount so a
  // space switch or `spaces_save` in `spaces` refreshes without polling.
  useEffect(() => {
    ensureStyle();
    let frame = 0;
    let lastSwitcherSig = readSwitcherSignature();
    const schedule = () => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        syncAll(desiredRef.current);
      });
    };
    const checkSwitcher = (): boolean => {
      const nextSig = readSwitcherSignature();
      if (nextSig !== "" && nextSig !== lastSwitcherSig) {
        lastSwitcherSig = nextSig;
        refreshNow();
        return true;
      }
      if (nextSig === "") lastSwitcherSig = "";
      return false;
    };
    const activity = watchActivity();
    const motion = sidebarMotion();
    let observedRoots: readonly Element[] = [];
    const observer = new MutationObserver((records) => {
      let needsSync = false;
      let needsPrune = false;
      let needsSwitcherCheck = false;
      let needsSectionRefresh = false;

      // A new sidebar column means the cached identity is gone; rows may have
      // arrived inside it before this batch, so the first batch after that is a
      // full pass. `syncAll` is document-wide and needs no root of its own.
      const roots = currentSidebarRoots();
      if (roots !== observedRoots) {
        observedRoots = roots;
        needsSync = true;
      }

      for (const record of records) {
        // Chat, panels, dialogs: nothing here is marked or watched.
        if (!inSidebar(roots, record.target)) continue;
        if (record.attributeName === "data-clay-state" || record.attributeName === "data-clay-status" ||
            record.attributeName === HIDDEN_ATTR || record.attributeName === "data-child-thread-id" ||
            record.attributeName === "hidden") {
          activity.schedule();
          continue;
        }
        if (record.type === "childList") {
          if (!needsSwitcherCheck && touchesSwitcherAncestors(record.target)) {
            needsSwitcherCheck = true;
          }
          for (const added of record.addedNodes) {
            if (!(added instanceof Element)) continue;
            if (added.matches("[data-child-thread-row],.bb-clay-status") ||
                added.querySelector("[data-child-thread-row],.bb-clay-status")) activity.schedule();
            if (!needsSync && touchesContract(added)) needsSync = true;
            if (!needsSwitcherCheck && touchesSwitcher(added)) {
              needsSwitcherCheck = true;
            }
            if (!needsSectionRefresh && touchesProjectSection(added)) {
              needsSectionRefresh = true;
            }
          }
          for (const removed of record.removedNodes) {
            if (!(removed instanceof Element)) continue;
            if (removed.matches("[data-child-thread-row],.bb-clay-status") ||
                removed.querySelector("[data-child-thread-row],.bb-clay-status")) activity.schedule();
            if (!needsPrune && (marked.has(removed) || touchesContract(removed))) {
              needsPrune = true;
            }
            if (!needsSectionRefresh && touchesProjectSection(removed)) {
              needsSectionRefresh = true;
            }
          }
          continue;
        }
        const target = record.target;
        if (!(target instanceof Element)) continue;
        if (
          (record.attributeName === "data-clay-unread" || record.attributeName === "data-clay-current") &&
          target.matches('[data-clay-row][data-clay-current="true"]')
        ) {
          motion.stopMoves();
          transition.current?.onRowChange(target);
        }
        if (!needsSwitcherCheck && touchesSwitcherAncestors(target)) {
          needsSwitcherCheck = true;
        }
        // React may recycle a row anchor for a different thread (including
        // clearing `data-sidebar-thread-id`), and a project heading carries its
        // project name in the label.
        if (
          record.attributeName === ROW_ATTR &&
          (target.matches(ROW_SELECTOR) || marked.has(rowOf(target)))
        ) {
          needsSync = true;
        } else if (
          record.attributeName === "aria-label" &&
          (target.matches(PROJECT_SECTION_SELECTOR) || marked.has(target))
        ) {
          needsSync = true;
        }
      }

      if (needsPrune) pruneDetachedMarks();
      const switched = needsSwitcherCheck && checkSwitcher();
      if (!switched && needsSectionRefresh) refreshSoon();
      if (needsSync || needsPrune || needsSectionRefresh) {
        activity.schedule();
        motion.schedule();
      }
      if (needsSync) schedule();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [HIDDEN_ATTR, "data-clay-state", "data-clay-status", "data-child-thread-id", "hidden", ROW_ATTR, "aria-label", "aria-current", "data-clay-current", "data-clay-unread"],
    });
    // An already drawn sidebar needs no frame delay on first paint.
    syncAll(desiredRef.current);
    return () => {
      observer.disconnect();
      activity.dispose();
      motion.dispose();
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [refreshNow, refreshSoon]);

  // State or route changed: apply straight away so the kept row does not blink.
  useEffect(() => {
    ensureStyle();
    syncAll(desired);
    // A previous space's answer can arrive after another click.
    if (state && loading.current?.name === (state.activeSpaceName ?? "All projects")) {
      stopLoading();
    }
  }, [desired, state, stopLoading]);

  // Plugin disabled, window closed or generation replaced: leave nothing hidden.
  useEffect(
    () => () => {
      unmarkAll();
      removeStyle();
    },
    [],
  );

  return null;
}

