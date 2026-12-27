# tidemark

Formats tide times for a harbour notice board.

    import { formatTide } from "tidemark";
    formatTide({ kind: "high", time: "06:40", metres: 4.23 }); // "HIGH 06:40  4.2 m"
