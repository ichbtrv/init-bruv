/** Splits text into terminal rows, keeping its indent, so that a page knows how many rows it takes. */
export function wrap(text: string, width: number) {
  const indent = /^ */.exec(text)![0];
  const rows = [indent];
  for (const word of text.slice(indent.length).split(" ")) {
    const row = rows.at(-1)!;
    if (row.trim() && row.length + word.length + 1 > width) rows.push(indent + word);
    else rows[rows.length - 1] = row.trim() ? `${row} ${word}` : row + word;
  }
  return rows;
}
