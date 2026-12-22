// Regression harness: drives the real static/app.js initPlayer against a real
// TCP HTTP server using real fetch, with only the DOM stubbed. Used to verify
// that a waiting player recovers when a ready artifact's cache row is deleted
// by normal LRU eviction between the initial prepare and the next status poll.
// Usage: node testdata/waiting-client.cjs <baseURL> <fileID>
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const [base, id] = process.argv.slice(2);

(async () => {
  // Navigate the real UI path: search API with an explicit Safari profile
  // (Chromium user-agent must not override it), follow the watch URL, extract
  // the profile the server resolved for the player.
  const search = await (await fetch(base + '/api/search?q=alpha&profile=safari')).json();
  assert(search.results.length, 'search API returned no results');
  const watch = search.results[0].watch_url;
  assert(watch && watch.includes('profile=safari'), 'watch URL must keep the explicit profile');
  const html = await (await fetch(base + watch)).text();
  const profile = (html.match(/data-profile="([^"]+)"/) || [])[1];
  assert.equal(profile, 'safari', 'watch page must carry the resolved profile to the player');

  const statusEl = { textContent: '', classList: { add() {}, remove() {} } };
  const video = { addEventListener() {}, play() { return Promise.resolve(); } };
  const holder = { dataset: { file: id, profile }, querySelector: () => video };
  let polls = 0, posts = 0;
  const states = {};

  const sandbox = {
    navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36' },
    document: {
      querySelector() { return null; },
      querySelectorAll() { return []; },
      getElementById() { return statusEl; },
      addEventListener() {},
    },
    URLSearchParams,
    setTimeout(fn) { setTimeout(fn, 10); },
    fetch: async (url, opts) => {
      if (url.includes('/status?')) {
        polls++;
        assert(url.includes('profile=safari'), 'status request must carry the explicit profile');
      }
      if (url.endsWith('/prepare')) {
        posts++;
        assert(String(opts.body).includes('profile=safari'), 'prepare request must carry the explicit profile');
      }
      const response = await fetch(base + url, opts);
      if (url.includes('/status?')) {
        const data = await response.clone().json();
        const state = (data.artifact && data.artifact.state) || data.mode;
        states[state] = (states[state] || 0) + 1;
      }
      return response;
    },
  };

  // Load the unmodified, unpatched application source. No source substitution.
  const source = fs.readFileSync(path.join(__dirname, '..', 'static', 'app.js'), 'utf8');
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  sandbox.document.querySelector = (selector) => (selector === '[data-player]' ? holder : null);
  await sandbox.initPlayer();

  let delivered = 0;
  if (video.src) {
    delivered = (await fetch(base + video.src)).status;
  }
  console.log(JSON.stringify({ polls, posts, states, src: video.src || '', delivered, message: statusEl.textContent, profile }));
  assert(video.src, 'waiting player must attach a media URL');
  assert.equal(delivered, 200, 'attached artifact must be deliverable with HTTP 200');
  assert(states.none > 0, 'harness must have observed the evicted "none" artifact state');
  assert(states.ready > 0, 'harness must end at a ready artifact');
  assert(posts >= 2, 'waiting player must have re-POSTed preparation after eviction (initial + recovery)');
  assert(polls < 900, 'the wait loop must terminate via recovery, not by exhausting polls');
})().catch((e) => { console.error(e); process.exitCode = 1; });
