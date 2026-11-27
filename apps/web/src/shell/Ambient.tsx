import { useEffect } from "react";

/**
 * Tavelle's ambient background: arcs.
 *
 * Three wide rings spread from the bottom-right corner, like a ripple seen from
 * very close. Each belongs to a level of the product and has its own colour:
 *
 *   1. the organisation: the outer ring
 *   2. the business you are working in: the middle ring
 *   3. the customer you are looking at: the centre
 *
 * Only the levels you are inside are present, so the page changes colour as you
 * go deeper. The colours are the same for every business.
 *
 * It is plain CSS: no canvas, no animation loop. Nothing moves while you work;
 * a ring only arrives or leaves when you change level. Colours come from tokens,
 * so a dark theme restyles it without touching this file.
 */

export type AmbientDepth = 1 | 2 | 3;

/** Tell the background how many levels deep you are. */
export function useAmbient(depth: AmbientDepth) {
  useEffect(() => {
    document.documentElement.dataset.ambientDepth = String(depth);
  }, [depth]);
}

export function Ambient() {
  return (
    <div className="ambient" aria-hidden="true">
      <div className="arc arc--org" />
      <div className="arc arc--business" />
      <div className="arc arc--customer" />
    </div>
  );
}
