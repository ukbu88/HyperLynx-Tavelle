import { useEffect } from "react";

/** Rows of choices where one is chosen, and the class that marks the chosen one. */
const GROUPS = ".views, .tabs, .topnav";
const CHOSEN = ".view--active, .tab--active, .topnav__link--active";

/** Tells a row where its chosen item sits, so the row's line can be drawn under it. */
function place(group: HTMLElement) {
  const chosen = group.querySelector<HTMLElement>(CHOSEN);
  if (!chosen) {
    delete group.dataset.line;
    return;
  }
  const style = getComputedStyle(chosen);
  const padLeft = parseFloat(style.paddingLeft) || 0;
  const padRight = parseFloat(style.paddingRight) || 0;
  group.style.setProperty("--line-x", `${chosen.offsetLeft + padLeft}px`);
  group.style.setProperty("--line-w", `${chosen.offsetWidth - padLeft - padRight}px`);
  // The line appears in place the first time, and only slides after that.
  if (!group.dataset.line) {
    requestAnimationFrame(() => {
      group.dataset.line = "on";
    });
  }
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
    const observer = new MutationObserver(schedule);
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
