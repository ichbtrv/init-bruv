/** Formats one tide as a line for the notice board. `metres` is the height of the water. */
export function formatTide({ kind, time, metres }) {
  return `${kind.toUpperCase()} ${time}  ${metres.toFixed(1)} m`;
}
