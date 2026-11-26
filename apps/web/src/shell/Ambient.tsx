import { useEffect } from "react";

/**
 * Tavelle's ambient background: layers.
 *
 * Three large, soft sheets sit at different depths behind the app and overlap,
 * the way the product itself is layered:
 *
 *   1. the organisation, at the back
 *   2. the business you are working in, above it
 *   3. the customer you are looking at, on top
 *
 * Only the layers you are actually inside are present. Organisation pages show
 * one sheet; a business shows two; opening a customer brings in the third. The
 * business and customer sheets sit slightly differently for each business and
 * customer, so switching moves them.
 *
 * It is plain CSS: no canvas, no animation loop. Nothing moves while you work;
 * the sheets only glide when you change where you are. Colours and shadows come
 * from tokens, so a dark theme restyles it without touching this file.
 */

export type AmbientDepth = 1 | 2 | 3;

/** Deterministic −1…1 from a string, so a given business always sits the same way. */
function lean(seed: string, salt: number) {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < seed.length; i += 1) {
    h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  }
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (((h ^ (h >>> 16)) >>> 0) / 4294967295) * 2 - 1;
}

/**
 * Tell the background where you are. `depth` is how many layers you are inside;
 * the seeds are any stable id for the current business and customer.
 */
export function useAmbient(
  depth: AmbientDepth,
  businessSeed: string | null = null,
  customerSeed: string | null = null,
) {
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.ambientDepth = String(depth);
    const set = (name: string, value: string) => root.style.setProperty(name, value);
    const b = businessSeed ?? "";
    const c = customerSeed ?? "";
    set("--amb-bx", `${(lean(b, 1) * 3.5).toFixed(2)}vw`);
    set("--amb-by", `${(lean(b, 2) * 4).toFixed(2)}vh`);
    set("--amb-br", `${(lean(b, 3) * 1.6).toFixed(2)}deg`);
    set("--amb-cx", `${(lean(c, 4) * 3).toFixed(2)}vw`);
    set("--amb-cy", `${(lean(c, 5) * 3.5).toFixed(2)}vh`);
    set("--amb-cr", `${(lean(c, 6) * 1.4).toFixed(2)}deg`);
  }, [depth, businessSeed, customerSeed]);
}

export function Ambient() {
  return (
    <div className="ambient" aria-hidden="true">
      <div className="sheet sheet--org" />
      <div className="sheet sheet--business" />
      <div className="sheet sheet--customer" />
    </div>
  );
}
