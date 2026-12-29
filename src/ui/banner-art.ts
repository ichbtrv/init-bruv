type Rgb = readonly [number, number, number];
/** `plain` replaces `char` when there is no color to tell cells apart. */
type Cell = { char: string; plain?: string; fg: Rgb; bg: Rgb };

const RED: Rgb = [200, 16, 46];
const WHITE: Rgb = [235, 235, 235];
const BLUE: Rgb = [1, 33, 105];
const INK: Rgb = [8, 8, 16];

type Letters = Record<string, string[]>;
const spell = (letters: Letters) =>
  letters.I!.map((_, row) => [..."INIT BRUV"].map((letter) => letters[letter]![row]).join("."));

type Tile = { at: number; size: number };

function flagCell(across: Tile, down: Tile): Cell {
  // Half blocks give each row two pixels, which a flag this small needs. Odd sizes give it a middle pixel to center on.
  const halfWidth = Math.floor((across.size - 2) / 2);
  const halfHeight = down.size - 1;
  const pixel = (half: number) =>
    unionJack(across.at - halfWidth, down.at * 2 + half - halfHeight, halfWidth, halfHeight);
  const top = pixel(0);
  return {
    char: "▀",
    plain: top === RED ? "#" : top === WHITE ? "=" : top === BLUE ? "." : " ",
    fg: scale(top, 0.9),
    bg: scale(pixel(1), 0.9),
  };
}

function tile(at: number, length: number, count: number) {
  const index = Math.floor((at * count) / length);
  const start = Math.ceil((index * length) / count);
  return { at: at - start, size: Math.floor(length / count) };
}

/** One pixel of a flag, as an offset from its center. Widths are whole pixels so that every flag looks the same. */
function unionJack(x: number, y: number, halfWidth: number, halfHeight: number) {
  const [dx, dy] = [Math.abs(x), Math.abs(y)];
  if (dx > halfWidth || dy > halfHeight) return INK;
  if (dx <= 1 || dy === 0) return RED;
  if (dx <= 2 || dy === 1) return WHITE;
  // There is no room for red inside the white diagonal.
  return Math.abs(dx - (dy / halfHeight) * halfWidth) < 1.2 ? WHITE : BLUE;
}

/** A single row of flags, for the top of the other screens. */
export function flagLines(columns: number, depth: number) {
  const height = 4;
  const count = Math.max(1, Math.floor(columns / (height * 4)));
  return paint(
    Array.from({ length: height }, (_, y) =>
      Array.from({ length: columns }, (_, x) =>
        flagCell(tile(x, columns, count), { at: y, size: height }),
      ),
    ),
    depth,
  );
}

const SLAB: Letters = {
  I: ["####", ".##.", ".##.", ".##.", "####"],
  N: ["###...###", ".####..#.", ".#.###.#.", ".#..####.", "###...###"],
  T: ["######", "#.##.#", "..##..", "..##..", ".####."],
  B: ["#######", ".##..##", ".######", ".##..##", "#######"],
  R: ["#######.", ".##..##.", ".######.", ".##.##..", "###..###"],
  U: ["###.###", ".##.##.", ".##.##.", ".##.##.", "..###.."],
  V: ["###.###", ".##.##.", ".##.##.", "..###..", "...#..."],
  " ": ["...", "...", "...", "...", "..."],
};
const SLAB_TITLE = spell(SLAB);
const FADE: readonly [Rgb, Rgb, Rgb] = [
  [226, 38, 60],
  [245, 245, 245],
  [62, 116, 240],
];

export const TITLE_COLUMNS = SLAB_TITLE[0]!.length + 4;
export const TITLE_ROWS = SLAB_TITLE.length;

/** The title for the menu: striped slab letters after the IBM logo, fading from red through white to blue. */
export function titleLines(depth: number) {
  // This block leaves the top quarter of its cell empty, which draws the gap between stripes.
  const stripe = "▆";
  return SLAB_TITLE.map((line) =>
    [...line]
      .map((cell, x) =>
        cell !== "#"
          ? " "
          : depth < 8
            ? stripe
            : `\x1b[38;${ansi(fade(x / (line.length - 1)), depth)}m${stripe}\x1b[0m`,
      )
      .join(""),
  );
}

function fade(at: number) {
  const [from, to] = at < 0.5 ? [FADE[0], FADE[1]] : [FADE[1], FADE[2]];
  const part = (at * 2) % 1 || (at === 1 ? 1 : 0);
  return from.map((c, i) => c + (to[i]! - c) * part) as unknown as Rgb;
}

/** One string per row. `depth` is `stdout.getColorDepth()`: 24-bit, 256 colors, or plain text below that. */
function paint(cells: Cell[][], depth: number) {
  return cells.map((row) => {
    if (depth < 8) return row.map((cell) => cell.plain ?? cell.char).join("");
    let last = "";
    const text = row.map(({ char, fg, bg }) => {
      const code = `\x1b[38;${ansi(fg, depth)};48;${ansi(bg, depth)}m`;
      const out = code === last ? char : code + char;
      last = code;
      return out;
    });
    return `${text.join("")}\x1b[0m`;
  });
}

function ansi(color: Rgb, depth: number) {
  if (depth >= 24) return `2;${color.map(Math.round).join(";")}`;
  const [r, g, b] = color.map((c) => Math.round((c / 255) * 5)) as unknown as Rgb;
  return `5;${16 + 36 * r + 6 * g + b}`;
}

const scale = (color: Rgb, by: number) => color.map((c) => Math.min(255, c * by)) as unknown as Rgb;
