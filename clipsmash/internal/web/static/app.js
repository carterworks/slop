// clipsmash UI behaviour: browser profile detection, on-demand playback
// preparation, and small catalog actions.

function detectProfile() {
  var ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod/.test(ua)) return "safari";
  if (/^((?!chrome|android|crios|fxios|edg|opr).)*safari/i.test(ua)) return "safari";
  return "chromium";
}

async function postForm(url, params) {
  var body = new URLSearchParams(params);
  var res = await fetch(url, { method: "POST", body: body, headers: { "Content-Type": "application/x-www-form-urlencoded" } });
  var text = await res.text();
  try { return JSON.parse(text); } catch (e) { return { error: text || res.statusText }; }
}

async function fetchStatus(fileID, profile) {
  var res = await fetch("/api/playback/status?file=" + encodeURIComponent(fileID) + "&profile=" + encodeURIComponent(profile));
  return res.json();
}

async function waitForReady(fileID, profile, statusEl) {
  // A published artifact can become stale (media/configuration replaced
  // after publication), missing (removed file), or none (the cache row
  // deleted by normal LRU eviction or invalidation) while we are polling.
  // The server's failure path may also temporarily discard an obsolete
  // generation that way. Recover in the active request: re-prepare with a
  // small bounded, deduplicated budget instead of polling to the 15-minute
  // limit or re-issuing a POST on every poll. A redundant re-prepare is
  // harmless: the server never resets a pending or running job.
  var maxPrepares = 5;
  var prepares = 0;
  var prepareInFlight = false;
  for (var i = 0; i < 900; i++) {
    await new Promise(function (r) { setTimeout(r, 1000); });
    var status = await fetchStatus(fileID, profile);
    if (status.ready) return status;
    if (status.artifact && status.artifact.state === "failed") {
      statusEl.textContent = "Playback preparation failed: " + (status.artifact.error || "unknown error");
      statusEl.classList.add("error");
      return null;
    }
    var state = status.artifact && status.artifact.state;
    if ((state === "none" || state === "stale" || state === "missing") && !prepareInFlight && prepares < maxPrepares) {
      prepares++;
      prepareInFlight = true;
      postForm("/api/playback/prepare", { file: fileID, profile: profile })
        .then(function () { prepareInFlight = false; })
        .catch(function () { prepareInFlight = false; });
      statusEl.textContent = "The prepared playback is no longer current; requesting preparation…";
      continue;
    }
    var pct = status.artifact && status.artifact.progress ? Math.round(status.artifact.progress * 100) : 0;
    statusEl.textContent = "Preparing playback… " + pct + "%";
  }
  statusEl.textContent = "Playback preparation is taking longer than expected." +
    (prepares > 0 ? " " + prepares + " re-preparation request(s) were sent; reload the page to keep retrying." : "");
  return null;
}

async function initPlayer() {
  var holder = document.querySelector("[data-player]");
  if (!holder) return;
  var video = holder.querySelector("video");
  var statusEl = document.getElementById("player-status");
  var fileID = holder.dataset.file;
  var startMs = Number(holder.dataset.startMs || 0);
  var leadMs = Number(holder.dataset.leadMs || 2000);
  // The watch page resolves the server plan's profile once; detection is
  // only the fallback (plain search navigation).
  var profile = holder.dataset.profile || detectProfile();

  var status;
  try {
    status = await fetchStatus(fileID, profile);
  } catch (e) {
    statusEl.textContent = "Could not reach the server.";
    statusEl.classList.add("error");
    return;
  }
  if (status.mode === "unsupported") {
    statusEl.textContent = "This file cannot be played in this browser. " + (status.reason || "Video transcoding is outside v1.");
    statusEl.classList.add("error");
    return;
  }
  if (status.mode === "remux" && !status.ready) {
    statusEl.textContent = "Preparing playback…";
    var prepared = await postForm("/api/playback/prepare", { file: fileID, profile: profile });
    if (prepared.error) {
      statusEl.textContent = "Playback preparation failed: " + prepared.error;
      statusEl.classList.add("error");
      return;
    }
    status = await waitForReady(fileID, profile, statusEl);
    if (!status) return;
  }
  var src = status.media_url || status.playback_url;
  if (!src) {
    statusEl.textContent = "No playable URL was produced.";
    statusEl.classList.add("error");
    return;
  }
  video.src = src;
  video.addEventListener("loadedmetadata", function () {
    var t = Math.max(0, startMs / 1000 - leadMs / 1000);
    try { video.currentTime = t; } catch (e) {}
  }, { once: true });
  video.addEventListener("error", function () {
    statusEl.hidden = false;
    statusEl.classList.remove("warn");
    statusEl.classList.add("error");
    statusEl.textContent = "Playback failed: " + (video.error && video.error.message ? video.error.message : "unknown browser error");
  });
  // Chromium cannot always decode HEVC even though the container and codec
  // names look playable; detect a black picture with advancing audio.
  var stallChecked = false;
  video.addEventListener("playing", function () {
    if (stallChecked) return;
    stallChecked = true;
    setTimeout(function () {
      if (!video.paused && video.videoWidth === 0) {
        statusEl.hidden = false;
        statusEl.classList.remove("error");
        statusEl.classList.add("warn");
        statusEl.textContent = "Audio is playing but no video frames are decoding. This browser likely cannot decode " +
          (status.video_codec || "this video codec") + "; try Safari/iOS or a device with hardware decoding.";
      }
    }, 4000);
  });
  statusEl.hidden = true;
  video.play().catch(function () { /* autoplay may be blocked; controls remain */ });
  document.querySelectorAll("[data-jump]").forEach(function (button) {
    button.addEventListener("click", function () {
      video.currentTime = Math.max(0, startMs / 1000 - leadMs / 1000);
      video.play().catch(function () {});
    });
  });
}

function initActions() {
  document.querySelectorAll("[data-scan]").forEach(function (button) {
    button.addEventListener("click", async function () {
      button.disabled = true;
      button.textContent = "Scanning…";
      await postForm("/api/scan", {});
      setTimeout(function () { location.reload(); }, 2000);
    });
  });
  document.querySelectorAll("[data-reprocess]").forEach(function (button) {
    button.addEventListener("click", async function () {
      button.disabled = true;
      button.textContent = "Queued";
      await postForm("/api/reprocess", { file_id: button.dataset.reprocess });
    });
  });
  var form = document.querySelector("form[data-selection]");
  if (form) {
    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      var data = Object.fromEntries(new FormData(form).entries());
      var result = await postForm("/api/selection", data);
      if (result.error) { alert(result.error); return; }
      location.reload();
    });
    var auto = document.querySelector("[data-selection-auto]");
    if (auto) {
      auto.addEventListener("click", async function () {
        var fileID = form.querySelector('input[name="file_id"]').value;
        var result = await postForm("/api/selection", { file_id: fileID, source_id: "" });
        if (result.error) { alert(result.error); return; }
        location.reload();
      });
    }
  }
}

initPlayer();
initActions();
