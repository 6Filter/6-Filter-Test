import assert from "node:assert/strict";
import { galleryPointsFromReport } from "../lib/skillLogsView.js";

const report = [
  "F1: 9/20. Wrong: niche warm occasion. Fix: name a benchmark-beating attribute.",
  "F2: 1/20. Wrong: margin gate fails. Fix: declare COGS and margin.",
  "F3: 6.5/20. Wrong: price is unproven. Fix: state why volume holds.",
  "F4: 14/20. Wrong: seasonal occasion. Fix: keep as is.",
  "F5: 2.5/20. Wrong: no revenue bridge. Fix: build the funnel.",
].join("\n");

const points = galleryPointsFromReport(report, {});
assert.deepEqual(points.wrongPoints, ["margin gate fails.", "no revenue bridge."]);
assert.deepEqual(points.fixPoints, ["declare COGS and margin.", "build the funnel."]);
assert.deepEqual(galleryPointsFromReport("SCORE: 80/100", {}), { wrongPoints: [], fixPoints: [] });
assert.equal(galleryPointsFromReport("Wrong: only one line", {}).wrongPoints[0], "only one line");
console.log("gallery points ok");
