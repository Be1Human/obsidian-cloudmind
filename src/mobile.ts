import type { Component } from "obsidian";

interface MapView {
  scale: number;
  setScale(scale: number, x: number, y: number): void;
  translateXY(dx: number, dy: number): void;
}

export interface TouchMap {
  view: MapView;
  command: { history: string[]; originAddHistory(): void };
  renderer: {
    activeNodeList: unknown[];
    textEdit: {
      show(options: { node: unknown }): Promise<void>;
      textEditNode: HTMLElement | null;
    };
  };
}

export function recordInitialTree(map: TouchMap) {
  // The library defers the initial undo snapshot for 300 ms. Otherwise an
  // immediate first edit can become the baseline and never trigger a save.
  if (!map.command.history.length) map.command.originAddHistory();
}

export const MOBILE_GROUPS = [
  ["edit", "child", "sibling", "fold", "openlink"],
  ["undo", "redo"],
  ["note", "wikilink", "parent", "summary", "frame", "relation", "link", "tag", "icon"],
  ["fill", "textColor", "bold", "italic", "shape"],
  ["layout", "theme", "rainbow", "export", "more"],
  ["delete"],
];

function sample(canvas: HTMLElement, touches: TouchList) {
  const a = touches[0];
  const b = touches[1] ?? a;
  const rect = canvas.getBoundingClientRect();
  return {
    x: (a.clientX + b.clientX) / 2 - rect.left,
    y: (a.clientY + b.clientY) / 2 - rect.top,
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
    count: touches.length,
  };
}

// Native taps select nodes. A drag moves the canvas, never the underlying
// Markdown tree. Pinching keeps the point under the two fingers stationary.
export function bindCanvasTouch(owner: Component, canvas: HTMLElement, getMap: () => TouchMap | null) {
  let last: ReturnType<typeof sample> | null = null;
  let moving = false;
  const start = (event: TouchEvent) => {
    const touches = event.touches;
    last = touches.length && touches.length <= 2 &&
      Array.from(touches).every((t) => canvas.contains(t.target as Node))
      ? sample(canvas, touches) : null;
    moving = touches.length > 1;
    if (!last) return;
    event.stopPropagation();
    if (moving && event.cancelable) event.preventDefault();
  };
  const move = (event: TouchEvent) => {
    const map = getMap();
    if (!map || !last || event.touches.length !== last.count) return;
    event.stopPropagation();
    const now = sample(canvas, event.touches);
    const dx = now.x - last.x;
    const dy = now.y - last.y;
    if (!moving && Math.hypot(dx, dy) < 5) return;
    moving = true;
    if (event.cancelable) event.preventDefault();
    if (now.count === 2 && last.distance > 0 && now.distance > 0) {
      const scale = Math.max(0.1, Math.min(5, map.view.scale * now.distance / last.distance));
      map.view.setScale(scale, last.x, last.y);
    }
    map.view.translateXY(dx, dy);
    last = now;
  };
  const end = (event: TouchEvent) => {
    if (last && moving && event.cancelable) event.preventDefault();
    last = null;
    moving = false;
  };
  owner.registerDomEvent(canvas, "touchstart", start, { passive: false });
  owner.registerDomEvent(canvas, "touchmove", move, { passive: false });
  owner.registerDomEvent(canvas, "touchend", end, { passive: false });
  owner.registerDomEvent(canvas, "touchcancel", end);
}

export function editSelected(map: TouchMap | null) {
  const node = map?.renderer.activeNodeList[0];
  if (map && node) void map.renderer.textEdit.show({ node });
}

// Reuse the library's contenteditable so IME, wikilinks, undo and Markdown
// serialization follow the same path as they do on desktop.
export function positionEditor(map: TouchMap | null, controls: HTMLElement) {
  const box = map?.renderer.textEdit.textEditNode;
  if (!box || box.style.display === "none" || !controls.isConnected) return;
  const rect = controls.getBoundingClientRect();
  box.classList.add("cm-mobile-input");
  box.setCssProps({
    "--cm-input-x": rect.left + 8 + "px",
    "--cm-input-y": rect.bottom + 4 + "px",
    "--cm-input-width": Math.max(0, rect.width - 16) + "px",
  });
  if (box.ownerDocument.activeElement !== box && rect.width > 0) box.focus({ preventScroll: true });
}
