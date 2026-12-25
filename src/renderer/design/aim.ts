/** Whether the pointer goes to a submenu, on its way over the other lines of its menu. */
interface Point {
  x: number;
  y: number;
}

/** `to` is inside the triangle between where the pointer was and the near edge of the submenu. */
export function heading(from: Point, to: Point, beside: Pick<DOMRect, "left" | "right" | "top" | "bottom">): boolean {
  const x = beside.left >= from.x ? beside.left : beside.right;
  const width = x - from.x;
  const part = (to.x - from.x) / width;
  // Over it already, gone back, or straight up or down.
  if (width === 0 || part <= 0 || part > 1) return false;
  const at = (corner: number) => from.y + (corner - from.y) * part;
  return to.y >= at(beside.top) && to.y <= at(beside.bottom);
}
