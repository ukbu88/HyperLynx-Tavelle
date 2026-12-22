import { useEffect } from "react";

/** Rows of choices where one is chosen, and the class that marks the chosen one. */
const GROUPS = ".views, .tabs, .topnav";
const CHOSEN = ".view--active, .tab--active, .topnav__link--active";

const lastChosen = new WeakMap<HTMLElement, HTMLElement>();

/** Tells a row where its chosen item sits, so the row's line can be drawn under it. */
function place(group: HTMLElement) {
  const chosen = group.querySelector<HTMLElement>(CHOSEN);
  if (!chosen) {
    lastChosen.delete(group);
    delete group.dataset.line;
    return;
  }
  const prev = lastChosen.get(group);
  lastChosen.set(group, chosen);
  const style = getComputedStyle(chosen);
  const padLeft = parseFloat(style.paddingLeft) || 0;
  const padRight = parseFloat(style.paddingRight) || 0;
  const x = chosen.offsetLeft + padLeft;
  const w = Math.max(0, chosen.offsetWidth - padLeft - padRight);
  // If the same tab is still active (e.g. a count badge arrived or window resized),
  // snap the underline immediately instead of playing a phantom slide transition.
  const sameTab = prev === chosen && group.dataset.line === "on";
  if (sameTab) {
    group.dataset.line = "snap";
  }
  group.style.setProperty("--line-x", `${x}px`);
  group.style.setProperty("--line-w", `${w}px`);
  group.style.setProperty("--line-sx", String(w));
  // The line appears in place the first time, and only slides when the active tab changes.
  if (!group.dataset.line || sameTab) {
    requestAnimationFrame(() => {
      if (group.isConnected) group.dataset.line = "on";
    });
  }
}

function touchesNavGroup(node: Node | null): boolean {
  if (!node) return false;
  const el = node instanceof Element ? node : node.parentElement;
  if (!el) return false;
  return Boolean(el.closest(GROUPS) || el.querySelector(GROUPS));
}

/**
 * Keeps one line under the chosen item in every row of tabs, views and page
 * links, wherever they are on the page. The line belongs to the row, not the
 * item, so choosing another item slides it across instead of redrawing it.
 */
export function useSlidingLine() {
  useEffect(() => {
    let frame = 0;
    const placeAll = () => {
      frame = 0;
      document.querySelectorAll<HTMLElement>(GROUPS).forEach(place);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(placeAll);
    };
    const observer = new MutationObserver((records) => {
      for (const rec of records) {
        if (rec.type === "attributes" && touchesNavGroup(rec.target)) {
          schedule();
          return;
        }
        if (rec.type === "childList") {
          if (touchesNavGroup(rec.target)) {
            schedule();
            return;
          }
          for (const added of rec.addedNodes) {
            if (touchesNavGroup(added)) {
              schedule();
              return;
            }
          }
          for (const removed of rec.removedNodes) {
            if (touchesNavGroup(removed)) {
              schedule();
              return;
            }
          }
        }
      }
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class"],
    });
    window.addEventListener("resize", schedule);
    void document.fonts?.ready.then(schedule);
    schedule();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(frame);
    };
  }, []);
}
