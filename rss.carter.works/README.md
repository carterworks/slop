# rss.carter.works

Feeds for sites that don't publish their own.

| Feed                                                                                            | Source                                                                                                    |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| [`/snowbird-mountain-report.xml`](https://rss.carter.works/snowbird-mountain-report.xml) (Atom) | Snowbird's [plain-text snow report](https://api.snowbird.com/api/v1/dor/agent-friendly/snow-reports) |

## Snowbird mountain report

Snowbird posts one written report a day, around 5:30 a.m. Mountain Time. The
Worker fetches the plain-text version linked from the
[Mountain Report page](https://www.snowbird.com/the-mountain/mountain-report/current-conditions-weather/)
and turns it into an Atom feed with a single entry:

- The entry is titled with the day, new snow and base depth, e.g. "Saturday,
  December 19: 0″ new, 54″ base".
- Its id comes from the report's publish time, so each day's report is a new
  item in a feed reader.
- The body has the snow numbers as lists and the written report as paragraphs.

Snowbird's text and the generated feed are both cached for 15 minutes.

## Development

```sh
pnpm install
pnpm test    # parser and feed tests against a saved report
pnpm check   # types
pnpm exec alchemy deploy --stage prod
```

The `prod` stage deploys the `rss-carter-works` Worker and attaches
`rss.carter.works` as a custom domain, which brings its DNS record and
certificate in the `carter.works` zone.
