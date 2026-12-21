// Runs on every Netflix page from load (see content_scripts in manifest.json),
// so ads are handled without the popup ever being opened.
(() => {
  const AD_SPEED = 16;
  const AD_TIME_SELECTOR = '[data-uia="ads-info-time"]';

  // What each video goes back to after the ad: video -> { speed, muted }
  const savedStates = new Map();
  let resetTimeoutId = null;
  let lastSeconds = null;

  function parseAdSeconds(timeText) {
    const cleanText = String(timeText || "").trim();

    if (cleanText.includes(":")) {
      const seconds = cleanText
        .split(":")
        .reduce((total, part) => total * 60 + Number(part), 0);

      return Number.isNaN(seconds) ? null : seconds;
    }

    const digits = cleanText.replace(/[^\d.]/g, "");

    return digits === "" || Number.isNaN(Number(digits))
      ? null
      : Number(digits);
  }

  // Seconds left in the ad, or null when no ad is showing
  function getAdSeconds() {
    const element = document.querySelector(AD_TIME_SELECTOR);
    const seconds = element && parseAdSeconds(element.textContent);

    return seconds > 0 ? seconds : null;
  }

  function fastForwardVideos() {
    document.querySelectorAll("video").forEach((video) => {
      if (!savedStates.has(video)) {
        savedStates.set(video, {
          speed: video.playbackRate,
          muted: video.muted,
        });
      }

      if (!video.muted) video.muted = true;
      if (video.playbackRate !== AD_SPEED) video.playbackRate = AD_SPEED;
    });
  }

  function restoreVideos() {
    savedStates.forEach(({ speed, muted }, video) => {
      video.playbackRate = speed;
      video.muted = muted;
    });
    savedStates.clear();
    resetTimeoutId = null;
    lastSeconds = null;
  }

  function scheduleRestore(seconds) {
    clearTimeout(resetTimeoutId);
    resetTimeoutId = setTimeout(() => {
      // The ad can outlast the estimate (buffering, pause): keep going if so
      const remaining = getAdSeconds();

      if (remaining === null) {
        restoreVideos();
      } else {
        fastForwardVideos();
        scheduleRestore(remaining);
      }
    }, (seconds / AD_SPEED) * 1000);
  }

  function handleAd() {
    const seconds = getAdSeconds();

    if (seconds === null) return;

    fastForwardVideos();

    if (seconds !== lastSeconds) {
      lastSeconds = seconds;
      scheduleRestore(seconds);
    }
  }

  // The popup's scripts share this isolated world. A speed picked during an ad
  // applies once the ad is over. Returns false when no ad is running.
  window.__setSpeedAfterAd = (speed) => {
    if (savedStates.size === 0) return false;

    savedStates.forEach((state) => {
      state.speed = speed;
    });

    return true;
  };

  window.__getSpeedAfterAd = () => {
    const [state] = savedStates.values();

    return state ? state.speed : null;
  };

  // Loading a new ad into the same <video> resets its speed
  ["loadeddata", "playing"].forEach((type) => {
    document.addEventListener(type, handleAd, true);
  });

  // document rather than body: body doesn't exist yet at document_start
  new MutationObserver(handleAd).observe(document, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  handleAd();
})();
