export function countWords(text) {
  return text.split(" ").length;
}

export function formatCount(file, words, json) {
  return json ? JSON.stringify({ file, words }) : `${words}\t${file}`;
}
