export const SOURCE_URL =
  "https://api.snowbird.com/api/v1/dor/agent-friendly/snow-reports";
export const REPORT_PAGE_URL =
  "https://www.snowbird.com/the-mountain/mountain-report/current-conditions-weather/";
export const FEED_URL = "https://rss.carter.works/snowbird-mountain-report.xml";
const TIME_ZONE = "America/Denver";

type Section =
  | { kind: "data"; heading: string; rows: [label: string, value: string][] }
  | { kind: "prose"; heading: string; paragraphs: string[] };

export interface Report {
  title: string;
  published: string;
  author: string;
  sections: Section[];
}

const FIELD = /^([^:]{1,60}):\s+(\S.*)$/;
const HEADING = /^\*\*(.+?):?\*\*$/;

export function parseReport(text: string): Report {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const fields = new Map<string, string>();
  const raw: { heading: string; lines: string[] }[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const heading = trimmed.match(HEADING);
    if (heading) {
      raw.push({ heading: heading[1], lines: [] });
    } else if (raw.length === 0) {
      const field = trimmed.match(FIELD);
      if (field) fields.set(field[1], field[2]);
    } else {
      raw.at(-1)!.lines.push(trimmed);
    }
  }

  const published = fields.get("Published Date");
  if (!published) throw new Error("Snow report has no Published Date");

  return {
    title: fields.get("Report title") ?? `Snow Report ${published}`,
    published: mountainTimeToIso(published),
    author: fields.get("Author") ?? "Snowbird",
    sections: raw.map(toSection).filter((s) => s !== undefined),
  };
}

function toSection(raw: {
  heading: string;
  lines: string[];
}): Section | undefined {
  // Snowbird writes a bare "Written Report Information:" label between the
  // numbers and the prose; it introduces nothing a reader needs.
  const lines = raw.lines.filter((l) => !/^[^:]+:$/.test(l));
  const content = lines.filter((l) => l !== "");
  if (content.length === 0) return undefined;

  const fields = content.map((l) => l.match(FIELD));
  if (fields.every((f) => f !== null)) {
    return {
      kind: "data",
      heading: raw.heading,
      rows: fields.map((f) => [f![1], f![2]]),
    };
  }

  const paragraphs = lines
    .join("\n")
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n/g, " ").trim())
    .filter((p) => p !== "");
  return { kind: "prose", heading: raw.heading, paragraphs };
}

function mountainTimeToIso(local: string): string {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
  if (!m) throw new Error(`Unrecognised Published Date: ${local}`);
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  // The offset at the naive instant is the true offset except within an hour
  // of a DST switch, which happens at 2 a.m. and never near report time.
  const offset = offsetMinutes(new Date(asUtc));
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${sign}${hh}:${mm}`;
}

function offsetMinutes(instant: Date): number {
  const name = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    timeZoneName: "longOffset",
  })
    .formatToParts(instant)
    .find((p) => p.type === "timeZoneName")!.value;
  const m = name.match(/GMT([+-])(\d{2}):(\d{2})/);
  if (!m) return 0;
  return (m[1] === "-" ? -1 : 1) * (+m[2] * 60 + +m[3]);
}

export function entryTitle(report: Report): string {
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(report.published));

  const value = (label: string) =>
    report.sections
      .flatMap((s) => (s.kind === "data" ? s.rows : []))
      .find(([l]) => l === label)?.[1];
  const inches = (v: string | undefined) => v?.match(/^\d+(\.\d+)?/)?.[0];

  const fresh = inches(value("24 Hour Total"));
  const base = inches(value("Base Depth"));
  const stats = [
    fresh !== undefined && `${fresh}″ new`,
    base !== undefined && `${base}″ base`,
  ].filter(Boolean);
  return stats.length > 0 ? `${day}: ${stats.join(", ")}` : day;
}

export function renderHtml(report: Report): string {
  return report.sections
    .map((section) => {
      const heading = `<h3>${escapeXml(section.heading)}</h3>`;
      if (section.kind === "data") {
        const rows = section.rows
          .map(
            ([label, value]) =>
              `<li><strong>${escapeXml(label)}:</strong> ${escapeXml(value)}</li>`,
          )
          .join("");
        return `${heading}<ul>${rows}</ul>`;
      }
      const paragraphs = section.paragraphs
        .map((p) => `<p>${inlineBold(escapeXml(p))}</p>`)
        .join("");
      return `${heading}${paragraphs}`;
    })
    .join("\n");
}

function inlineBold(escaped: string): string {
  return escaped.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}

export function renderAtom(report: Report): string {
  const id = `tag:rss.carter.works,2026:snowbird-mountain-report:${report.published}`;
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Snowbird Mountain Report</title>
  <subtitle>The daily snow report written by Snowbird's staff.</subtitle>
  <id>${escapeXml(FEED_URL)}</id>
  <link rel="self" type="application/atom+xml" href="${escapeXml(FEED_URL)}"/>
  <link rel="alternate" type="text/html" href="${escapeXml(REPORT_PAGE_URL)}"/>
  <updated>${report.published}</updated>
  <author><name>Snowbird</name></author>
  <entry>
    <title>${escapeXml(entryTitle(report))}</title>
    <id>${escapeXml(id)}</id>
    <link rel="alternate" type="text/html" href="${escapeXml(REPORT_PAGE_URL)}"/>
    <published>${report.published}</published>
    <updated>${report.published}</updated>
    <author><name>${escapeXml(report.author)}</name></author>
    <content type="html">${escapeXml(renderHtml(report))}</content>
  </entry>
</feed>
`;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
