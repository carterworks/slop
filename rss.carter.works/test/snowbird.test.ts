import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  entryTitle,
  parseReport,
  renderAtom,
  renderHtml,
} from "../src/snowbird.ts";

const fixture = readFileSync(
  new URL("./fixtures/snowbird-2026-12-19.txt", import.meta.url),
  "utf8",
);

test("reads the header fields and converts Mountain Time to an offset", () => {
  const report = parseReport(fixture);
  assert.equal(report.title, "Snow Report 2026-12-19 05:30:24");
  assert.equal(report.published, "2026-12-19T05:30:24-07:00");
  assert.equal(report.author, "Haley McBride");
});

test("uses the daylight-saving offset in spring", () => {
  const report = parseReport(
    fixture.replace(/2026-12-19 05:30:24/g, "2027-04-10 06:00:00"),
  );
  assert.equal(report.published, "2027-04-10T06:00:00-06:00");
});

test("splits the report into number lists and prose", () => {
  const { sections } = parseReport(fixture);
  assert.deepEqual(
    sections.map((s) => [s.kind, s.heading]),
    [
      ["data", "Snow Report Measurements"],
      ["data", "Snowbird's Snow Totals"],
      ["prose", "Resort Update"],
      ["prose", "Mountain Report"],
    ],
  );
  const totals = sections[1];
  assert.equal(totals.kind, "data");
  assert.deepEqual(totals.rows.at(-1), ["Season Total", "139 inches"]);
  const mountain = sections[3];
  assert.equal(mountain.kind, "prose");
  assert.equal(mountain.paragraphs.length, 4);
  assert.match(mountain.paragraphs[0], /^Good morning Birders!/);
});

test("titles the entry with the day, new snow and base", () => {
  assert.equal(
    entryTitle(parseReport(fixture)),
    "Saturday, December 19: 0″ new, 54″ base",
  );
});

test("escapes text and turns **bold** into strong", () => {
  const html = renderHtml(
    parseReport(
      fixture.replace(
        "Good morning Birders!",
        "**Heads up:** <Mineral> & Gad 2 open",
      ),
    ),
  );
  assert.match(
    html,
    /<p><strong>Heads up:<\/strong> &lt;Mineral&gt; &amp; Gad 2 open/,
  );
});

test("renders one Atom entry whose id is stable per report", () => {
  const feed = renderAtom(parseReport(fixture));
  assert.equal(feed.match(/<entry>/g)?.length, 1);
  assert.match(
    feed,
    /<id>tag:rss\.carter\.works,2026:snowbird-mountain-report:2026-12-19T05:30:24-07:00<\/id>/,
  );
  assert.match(feed, /<updated>2026-12-19T05:30:24-07:00<\/updated>/);
  assert.doesNotMatch(feed, /<content type="html">[^<]*<(?!\/content>)/);
});

test("rejects text with no Published Date", () => {
  assert.throws(() => parseReport("nothing here"), /no Published Date/);
});
