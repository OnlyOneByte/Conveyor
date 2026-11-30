import type { Locator } from "playwright";

interface Boxed {
  getBoundingClientRect(): { top: number; bottom: number; left: number; right: number };
}

export interface Edges {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export async function pairEdges(first: Locator, second: Locator): Promise<[Edges, Edges]> {
  const other = await second.elementHandle({ timeout: 5000 });
  const [a, b] = await first.evaluate(
    (el: Boxed, of: Boxed) =>
      [el, of].map((node) => {
        const { top, bottom, left, right } = node.getBoundingClientRect();
        return { top, bottom, left, right };
      }),
    other,
  );
  if (!a || !b) throw new Error("pairEdges: an element has no box");
  return [a, b];
}

export const rounded = ({ top, bottom, left, right }: Edges): Edges => ({
  top: Math.round(top),
  bottom: Math.round(bottom),
  left: Math.round(left),
  right: Math.round(right),
});
