// Runs next to the video, which is on rezka.ag itself or in the ashdi.vip player
// that uakino.best embeds. Offers a "Skip intro" button when a segment begins, or skips it right away if the user chose so.
// A segment that lasts until the end offers the next episode instead. The last
// episode stops where its credits or preview begin.
(() => {
  const isOnUakino = [...location.ancestorOrigins].some((origin) =>
    /^https?:\/\/([^/]+\.)?uakino\.best$/.test(origin),
  );

  const isOnRezka = /(^|\.)rezka\.ag$/.test(location.hostname);

  if (!isOnUakino && !isOnRezka) return;

  const MIN_EPISODE_SECONDS = 180; // anything shorter is an ad
  const BUTTON_SECONDS = 14;
  const FILL_SHARE = 2 / 3; // of that time, then the button waits, filled
  const END_MARGIN = 0.5; // a seek may land slightly before the segment's end
  const FINAL_MARGIN = 5; // seconds a final segment may stop before the end
  const STOP_MARGIN = 3; // seconds after which a segment was entered by seeking

  let autoSkip = {};
  let video = null;
  let segments = [];
  let loading = false;
  let hasNext = false;
  let isLastEpisode = false;
  let stopSegment = null; // where the last episode stops, once
  let openingNext = false;
  let current = null;
  let countdown = null; // of the visible button, in real time
  let progressFrame = 0;
  const autoSkipped = new Set();

  const button = createButton(() => {
    if (!current) return;

    if (leadsToNext(current)) {
      openNextEpisode();
    } else {
      skip(current);
    }
  });

  function askPage(question) {
    return chrome.runtime.sendMessage({ type: "askPage", question });
  }

  function createButton(onClick) {
    const host = document.createElement("div");
    // A popover is drawn above everything, including a fullscreen player
    host.popover = "manual";

    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        :host {
          all: initial;
          position: fixed !important; /* rezka.ag has a rule for its player */
          inset: auto 24px 88px auto;
          /* In the corner of the video, wherever that is on the page */
          position-anchor: auto;
          inset: auto calc(anchor(right, 0px) + 24px)
            calc(anchor(bottom, 0px) + 88px) auto;
        }
        :host(:not(:popover-open)) { display: none; }
        button {
          position: relative;
          height: 40px;
          padding: 0;
          border: 0;
          border-radius: 20px;
          overflow: hidden;
          background: rgb(70, 70, 70);
          color: white;
          font: 600 15px Arial, sans-serif;
          box-shadow: 0 1px 6px rgba(0, 0, 0, 0.5);
          cursor: pointer;
          transition: transform 0.16s ease-out;
          animation: appear 0.2s ease-out;
        }
        span {
          display: block;
          padding: 0 20px;
          line-height: 40px;
          white-space: nowrap;
        }
        /* The same text in the opposite colors, uncovered from the left */
        .fill {
          position: absolute;
          inset: 0;
          background: white;
          color: black;
          clip-path: inset(0 calc(100% - var(--progress, 0%)) 0 0);
        }
        button:hover { filter: brightness(0.88); }
        button:active { transform: scale(1.06, 0.94); }
        button:focus-visible { outline: 2px solid white; outline-offset: 2px; }
        @keyframes appear { from { opacity: 0; } }
        @media (prefers-reduced-motion: reduce) {
          button { transition: none; animation: none; }
        }
      </style>
      <button type="button">
        <span></span>
        <span class="fill" aria-hidden="true"></span>
      </button>
    `;

    const element = root.querySelector("button");
    element.addEventListener("click", onClick);

    // The player pauses or goes fullscreen on clicks that reach the page
    [
      "pointerdown",
      "pointerup",
      "mousedown",
      "mouseup",
      "touchstart",
      "touchend",
      "click",
      "dblclick",
    ].forEach((type) => {
      host.addEventListener(type, (event) => event.stopPropagation());
    });

    const isOpen = () => host.isConnected && host.matches(":popover-open");

    function open() {
      // Chrome ignores clicks on anything outside the fullscreen element
      const fullscreen = document.fullscreenElement;
      const parent =
        fullscreen && !(fullscreen instanceof HTMLVideoElement)
          ? fullscreen
          : document.documentElement;

      if (isOpen()) host.hidePopover();
      if (host.parentNode !== parent) parent.append(host);
      host.showPopover({ source: video }); // what anchor() refers to
    }

    return {
      show(text) {
        for (const label of element.children) label.textContent = text;
        open();
      },
      setProgress(share) {
        element.style.setProperty("--progress", `${share * 100}%`);
      },
      hide() {
        if (isOpen()) host.hidePopover();
      },
      reopen() {
        if (isOpen()) open();
      },
    };
  }

  function hideButton() {
    countdown = null;
    button.hide();
  }

  function showButton(segment) {
    const secondsLeft =
      (segment.end - END_MARGIN - video.currentTime) / video.playbackRate;

    countdown = {
      startedAt: performance.now(),
      duration: Math.min(BUTTON_SECONDS, secondsLeft) * 1000,
    };
    button.setProgress(0);
    button.show(
      leadsToNext(segment) ? "Next episode" : `Skip ${segment.type}`,
    );
    cancelAnimationFrame(progressFrame);
    progressFrame = requestAnimationFrame(updateButton);
  }

  // Runs on while the video is paused or changes speed, but the button never
  // outlasts its segment
  function updateButton() {
    if (!countdown) return;

    const share =
      (performance.now() - countdown.startedAt) / countdown.duration;
    const now = video.currentTime;

    if (
      share >= 1 ||
      now < current.start ||
      now >= current.end - END_MARGIN
    ) {
      hideButton();
      return;
    }

    button.setProgress(Math.min(share / FILL_SHARE, 1));
    progressFrame = requestAnimationFrame(updateButton);
  }

  function skip(segment) {
    hideButton();
    video.currentTime = Math.min(segment.end, video.duration - 0.1);
  }

  function leadsToNext(segment) {
    return hasNext && segment.end >= video.duration - FINAL_MARGIN;
  }

  async function openNextEpisode() {
    if (openingNext) return;

    openingNext = true;
    hideButton();
    openingNext = (await askPage("openNextEpisode")) === true;
  }

  // An intro or recap may be all that is known, but must not end the episode
  function findStopSegment() {
    if (!isLastEpisode) return null;

    return segments
      .filter(({ type }) => type === "credits" || type === "preview")
      .reduce(
        (last, segment) =>
          last && last.start >= segment.start ? last : segment,
        null,
      );
  }

  function leaveFullscreen() {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      askPage("exitFullscreen");
    }
  }

  function update() {
    const now = video.currentTime;
    const segment =
      segments.find(
        ({ start, end }) => now >= start && now < end - END_MARGIN,
      ) ?? null;

    if (segment === current) return;

    hideButton();

    // Still paused at 0:00 while an ad plays in another <video>: wait
    current = video.paused ? null : segment;

    if (!current) return;

    if (segment === stopSegment && now < segment.start + STOP_MARGIN) {
      stopSegment = null; // playing on is possible
      autoSkipped.add(segment);
      video.pause();
      leaveFullscreen();
      return;
    }

    // Only once, so that going back to watch a skipped segment is possible
    if (autoSkip[segment.type] && !autoSkipped.has(segment)) {
      autoSkipped.add(segment);

      if (autoSkip.nextEpisode && leadsToNext(segment)) {
        openNextEpisode();
      } else {
        skip(segment);
      }
    } else {
      showButton(segment);
    }
  }

  async function loadSegments(newVideo) {
    const { duration } = newVideo;

    video = newVideo;
    segments = [];
    loading = true;
    hasNext = false;
    isLastEpisode = false;
    stopSegment = null;
    openingNext = false;
    current = null;
    autoSkipped.clear();
    hideButton();

    const [stored, found] = await Promise.all([
      chrome.storage.sync.get("autoSkip"),
      chrome.runtime.sendMessage({ type: "getSegments", duration }),
    ]);

    // Another video may have started in the meantime
    if (video !== newVideo || newVideo.duration !== duration) return;

    const episode = await askPage("getEpisode");

    if (video !== newVideo || newVideo.duration !== duration) return;

    autoSkip = stored.autoSkip ?? {};
    segments = found;
    loading = false;
    hasNext = episode?.hasNext === true;
    isLastEpisode = episode?.hasNext === false;
    stopSegment = findStopSegment();
    update();
  }

  // These events don't bubble, but can be captured
  document.addEventListener(
    "loadedmetadata",
    ({ target }) => {
      if (
        Number.isFinite(target.duration) &&
        target.duration >= MIN_EPISODE_SECONDS
      ) {
        loadSegments(target);
      } else if (target === video) {
        segments = []; // an ad inside the episode's own <video>
        current = null;
        hideButton();
      }
    },
    true,
  );
  document.addEventListener(
    "timeupdate",
    ({ target }) => {
      if (target === video) update();
    },
    true,
  );
  document.addEventListener(
    "ended",
    ({ target }) => {
      if (target !== video || target.duration < MIN_EPISODE_SECONDS) return;

      if (isLastEpisode) {
        leaveFullscreen();
      } else if (autoSkip.nextEpisode) {
        askPage("continueAfterEnd");
      }
    },
    true,
  );
  document.addEventListener("fullscreenchange", () => button.reopen());

  // player-page.js makes the player believe that it is fullscreen itself
  function tellFullscreen(isFullscreen) {
    document.dispatchEvent(
      new CustomEvent("video-speed:fullscreen", { detail: isFullscreen }),
    );
  }

  document.addEventListener("video-speed:enter-fullscreen", async () => {
    if (await askPage("enterFullscreen")) {
      tellFullscreen(true);
    } else {
      document.dispatchEvent(new Event("video-speed:fullscreen-refused"));
    }
  });
  document.addEventListener("video-speed:exit-fullscreen", () => {
    askPage("exitFullscreen");
  });

  // Keep playing, and stay fullscreen, after the previous episode's player
  // opened this one
  window.addEventListener("load", async () => {
    if (await askPage("isFullscreen")) {
      document.dispatchEvent(new Event("video-speed:restore-fullscreen"));
    }

    if (await askPage("takeAutoplay")) {
      document.dispatchEvent(new Event("video-speed:play"));
    }
  });

  // The popup asks what can be skipped, uakino.js reports fullscreen changes
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "getPlayerStatus") {
      sendResponse({ started: video !== null, loading, segments });
    } else if (message.type === "fullscreenChanged") {
      tellFullscreen(message.isFullscreen);
    }
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (!changes.autoSkip) return;

    autoSkip = changes.autoSkip.newValue ?? {};
    current = null; // applies to the segment that is playing, too
    hideButton();
    if (video) update();
  });
})();
