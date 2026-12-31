import assert from "node:assert/strict";
import { chartURL, lineURL, barURL, donutURL, statURL } from "../src/core/lib.js";

const MAX_URL = 2048;
const verify = (name, url) => {
  assert.equal(typeof url, "string", `${name}: URL must be a string`);
  assert.ok(url.startsWith("https://quickchart.io/chart?"), `${name}: unexpected chart host`);
  assert.ok(url.length <= MAX_URL, `${name}: Discord image URL is ${url.length} characters (max ${MAX_URL})`);
  console.log(`PASS ${name}: ${url.length}/${MAX_URL} characters`);
};

// Long history: verifies sampling retains a usable graph URL.
verify("long line history", lineURL(Array.from({ length: 1200 }, (_, i) => 2 + Math.sin(i / 20) * 0.4 + i / 5000), true));

// Long bar chart: both data and per-bar colors must be sampled together.
verify("long bar chart", barURL(
  Array.from({ length: 1500 }, (_, i) => `LONG-CURRENCY-LABEL-${i}-${"x".repeat(50)}`),
  Array.from({ length: 1500 }, (_, i) => Math.sin(i / 30) * 100)
));

// Large doughnut chart and ordinary statistical thumbnail.
verify("large doughnut chart", donutURL(
  Array.from({ length: 1200 }, (_, i) => `Label ${i} ${"y".repeat(30)}`),
  Array.from({ length: 1200 }, (_, i) => i + 1),
  Array.from({ length: 1200 }, () => "#137333")
));
verify("statistics thumbnail", statURL(12, 4, 8));

// Ordinary chart must remain unchanged enough to be useful and below Discord's hard limit.
verify("ordinary line chart", chartURL({ type: "line", data: { labels: ["A", "B"], datasets: [{ data: [1, 2] }] } }, 640, 300));
