import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { onReadsChange, pendingReads } from "../lib/api";

/** The gap between one row of the page arriving and the next, as on the HyperLynx site. */
const STEP_MS = 90;
/** Rows after this one arrive together, so a long page doesn't keep you waiting. */
const MAX_STEPS = 5;
/** How long requests must stay quiet before the page counts as loaded. */
const QUIET_MS = 60;
/** A page that is still loading after this long shows anyway. */
const MAX_WAIT_MS = 1500;
const ARRIVE_MS = 760;

const SKIP = "dialog, .slideover, .scrim, .visually-hidden, [hidden], script, style";

function isFrosted(el: Element) {
  const style = getComputedStyle(el);
  const frost =
    style.backdropFilter ||
    (style as CSSStyleDeclaration & { webkitBackdropFilter?: string }).webkitBackdropFilter;
  return Boolean(frost && frost !== "none");
}

/**
 * The pieces of a page that arrive on their own: every frosted card, and every
 * block that holds none. A block that holds frosted cards is never one itself,
 * because fading it would switch its cards' frost off until the fade ended.
 */
function pieces(parent: Element): { list: HTMLElement[]; frost: boolean } {
  const list: HTMLElement[] = [];
  let frost = false;
  for (const child of parent.children) {
    if (!(child instanceof HTMLElement) || child.matches(SKIP)) continue;
    if (getComputedStyle(child).display === "none") continue;
    if (isFrosted(child)) {
      frost = true;
      list.push(child);
      continue;
    }
    const inside = pieces(child);
    if (inside.frost) {
      frost = true;
      list.push(...inside.list);
    } else {
      list.push(child);
    }
  }
  return { list, frost };
}

/** Starts every piece arriving, top row first. Returns how to tidy up afterwards. */
function arrive(root: HTMLElement) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
  const { list } = pieces(root);
  const tops = list.map((el) => Math.round(el.getBoundingClientRect().top / 12));
  const rows = [...new Set(tops)].sort((a, b) => a - b);
  list.forEach((el, i) => {
    const step = Math.min(rows.indexOf(tops[i]!), MAX_STEPS);
    el.style.setProperty("--arrive-delay", `${step * STEP_MS}ms`);
    el.dataset.arrive = "";
  });
  const tidy = () => {
    for (const el of list) {
      delete el.dataset.arrive;
      el.style.removeProperty("--arrive-delay");
    }
  };
  const timer = window.setTimeout(tidy, MAX_STEPS * STEP_MS + ARRIVE_MS + 120);
  return () => {
    window.clearTimeout(timer);
    tidy();
  };
}

/**
 * Holds a page back until what it asked the server for has come back, then
 * brings its pieces forward together, the way pages arrive on the HyperLynx
 * site. Give it a key that changes with the page so each page gets its own.
 */
export function PageArrive({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  // Children start their requests before this runs, so the count is already up.
  useEffect(() => {
    let quiet = 0;
    const go = () => setReady(true);
    const check = () => {
      window.clearTimeout(quiet);
      if (pendingReads() === 0) quiet = window.setTimeout(go, QUIET_MS);
    };
    const stop = onReadsChange(check);
    const cap = window.setTimeout(go, MAX_WAIT_MS);
    check();
    return () => {
      stop();
      window.clearTimeout(cap);
      window.clearTimeout(quiet);
    };
  }, []);

  useLayoutEffect(() => {
    if (ready && ref.current) return arrive(ref.current);
    return undefined;
  }, [ready]);

  return (
    <div className="page__content" data-enter={ready ? "in" : "wait"} ref={ref}>
      {children}
    </div>
  );
}
