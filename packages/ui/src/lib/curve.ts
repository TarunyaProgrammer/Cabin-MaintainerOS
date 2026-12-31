export interface Point {
  x: number;
  y: number;
}

export const toPoints = (values: number[], slots: number, width: number, height: number, max: number): Point[] =>
  values.map((value, i) => ({
    x: slots <= 1 ? 0 : (i / (slots - 1)) * width,
    y: height - (max === 0 ? 0 : value / max) * height,
  }));

/** Monotone cubic path: smooth, and never above or below the values it connects. */
export const smoothPath = (points: Point[]): string => {
  if (points.length === 0) return '';
  const n = (value: number) => Number(value.toFixed(2));
  const slopes = points.slice(1).map((p, i) => (p.y - points[i].y) / (p.x - points[i].x));
  const tangents = points.map((_, i) => {
    if (i === 0) return slopes[0] ?? 0;
    if (i === points.length - 1) return slopes[i - 1];
    const [a, b] = [slopes[i - 1], slopes[i]];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return points.reduce((path, p, i) => {
    if (i === 0) return `M${n(p.x)},${n(p.y)}`;
    const before = points[i - 1];
    const third = (p.x - before.x) / 3;
    return `${path}C${n(before.x + third)},${n(before.y + tangents[i - 1] * third)} ${n(p.x - third)},${n(p.y - tangents[i] * third)} ${n(p.x)},${n(p.y)}`;
  }, '');
};
