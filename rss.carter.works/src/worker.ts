import { FEED_URL, SOURCE_URL, parseReport, renderAtom } from "./snowbird.ts";

const CACHE_SECONDS = 900;

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: { allow: "GET, HEAD" },
      });
    }
    if (url.pathname !== new URL(FEED_URL).pathname) {
      return new Response("Not Found", { status: 404 });
    }

    const upstream = await fetch(SOURCE_URL, {
      cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true },
    } as RequestInit);
    if (!upstream.ok) {
      return new Response(`Snowbird answered ${upstream.status}`, {
        status: 502,
      });
    }

    let feed: string;
    try {
      feed = renderAtom(parseReport(await upstream.text()));
    } catch (error) {
      return new Response(`Could not read Snowbird's report: ${error}`, {
        status: 502,
      });
    }

    return new Response(request.method === "HEAD" ? null : feed, {
      headers: {
        "content-type": "application/atom+xml; charset=utf-8",
        "cache-control": `public, max-age=${CACHE_SECONDS}`,
      },
    });
  },
};
