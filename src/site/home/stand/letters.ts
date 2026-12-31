/**
 * A small pixel alphabet for the card stunt, one card per pixel. Rows 0 to 6 hold capitals and x-height
 * letters (x-height starts at row 2); rows 7 and 8 are the descender.
 */
const GLYPHS: Record<string, string[]> = {
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  v: ["", "", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  e: ["", "", ".###.", "#...#", "#####", "#....", ".###."],
  r: ["", "", "#.##.", "##..#", "#....", "#....", "#...."],
  y: ["", "", "#...#", "#...#", "#...#", ".####", "....#", "#...#", ".###."],
  o: ["", "", ".###.", "#...#", "#...#", "#...#", ".###."],
  w: ["", "", "#...#", "#...#", "#.#.#", "#.#.#", ".#.#."],
  a: ["", "", ".###.", "....#", ".####", "#...#", ".####"],
  n: ["", "", "#.##.", "##..#", "#...#", "#...#", "#...#"],
  s: ["", "", ".####", "#....", ".###.", "....#", "####."],
  ".": ["", "", "", "", "", "##", "##"],
  " ": ["", "", "", "", "", "", "", "", ""].map(() => "..."),
};

export const GLYPH_ROWS = 9;

function width(ch: string): number {
  return Math.max(...(GLYPHS[ch] ?? GLYPHS[" "]!).map((r) => r.length), ch === " " ? 3 : 1);
}

/** The cells of a line of text, as [column, row] with row 0 at the top. */
export function rasterLine(text: string): { cells: Array<[number, number]>; width: number } {
  const cells: Array<[number, number]> = [];
  let x = 0;
  for (const [i, ch] of Array.from(text).entries()) {
    const glyph = GLYPHS[ch] ?? GLYPHS[" "]!;
    glyph.forEach((row, y) => {
      for (let c = 0; c < row.length; c++) if (row[c] === "#") cells.push([x + c, y]);
    });
    x += width(ch) + (i < text.length - 1 ? 1 : 0);
  }
  return { cells, width: x };
}
