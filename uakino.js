// Runs on uakino.best pages. The video plays in an iframe from another site, so
// this only tells the other scripts which episode it is and opens the next one.
(() => {
  // "4 season", "4th season" or "season 4" (so "24 Season 2" is season 2 of 24)
  const SEASON =
    /(\d+)(?:st|nd|rd|th)?\s*(?:season|сезон)(?!\s*\d)|(?:season|сезон)\s*(\d+)/i;

  const SITE_NEXT_DELAY = 4000; // ms

  let startNextPlayer = false;

  // First number of "Серія 1", "серія 45 / 46", "episode 11-12", ...
  function episodeNumber(item) {
    const number = item?.textContent.match(/\d+/);

    return number ? Number(number[0]) : null;
  }

  function findActiveItem() {
    return document.querySelector(".playlists-videos li.active");
  }

  // The closest later episode with the same voice-over
  function findNextItem() {
    const active = findActiveItem();
    const number = episodeNumber(active);

    if (number === null) return null;

    return [...active.parentElement.children]
      .filter(
        (item) =>
          item.dataset.id === active.dataset.id &&
          item.dataset.voice === active.dataset.voice &&
          episodeNumber(item) > number,
      )
      .reduce(
        (next, item) =>
          next && episodeNumber(next) <= episodeNumber(item) ? next : item,
        null,
      );
  }

  function openNextEpisode() {
    const next = findNextItem();

    if (!next) return false;

    startNextPlayer = true;
    next.click();

    return true;
  }

  // The site usually opens the next episode itself soon after one has ended.
  // Doing it as well would skip an episode, so only step in if it didn't.
  function continueAfterEnd() {
    const ended = findActiveItem();

    setTimeout(() => {
      if (findActiveItem() === ended) openNextEpisode();
    }, SITE_NEXT_DELAY);
  }

  // After the last episode the site would open whatever is next in the list, such
  // as the first episode with another voice-over. This listener was added before
  // the site's own one, so it can keep the message from it.
  window.addEventListener("message", (event) => {
    if (
      event.data?.event === "finish" &&
      event.source === findPlayer()?.contentWindow &&
      episodeNumber(findActiveItem()) !== null &&
      !findNextItem()
    ) {
      event.stopImmediatePropagation();
    }
  });

  // Whether a player that has just loaded should start by itself
  function takeAutoplay() {
    const start = startNextPlayer;

    startNextPlayer = false;

    return start;
  }

  function readEpisode() {
    const name = document
      .querySelector("#dle-content .origintitle")
      ?.textContent.trim();
    const episode = episodeNumber(findActiveItem());

    if (!name || episode === null) return null;

    const season =
      name.match(SEASON) ?? location.pathname.match(/-(\d+)-sezon/);
    const title = name
      .replace(SEASON, "")
      .replace(/\(\s*\)/g, "")
      .split(" / ")[0]
      .replace(/^[\s,.:–-]+|[\s,.:–-]+$/g, "");

    return title === ""
      ? null
      : {
          title,
          season: season ? Number(season[1] ?? season[2]) : 1,
          episode,
          hasNext: findNextItem() !== null,
        };
  }

  function findPlayer() {
    return (
      document.querySelector("#playerfr") ??
      document.querySelector('iframe[src*="ashdi.vip"]')
    );
  }

  function isFullscreen() {
    return (
      document.fullscreenElement !== null &&
      document.fullscreenElement === findPlayer()
    );
  }

  // Works right after a click in the player. Fullscreen that starts here, not
  // inside the player, stays when the next episode loads.
  async function enterFullscreen() {
    if (isFullscreen()) return true;

    try {
      await findPlayer().requestFullscreen();
      return true;
    } catch {
      return false;
    }
  }

  async function exitFullscreen() {
    if (isFullscreen()) await document.exitFullscreen();
  }

  document.addEventListener("fullscreenchange", () => {
    chrome.runtime.sendMessage({
      type: "tellPlayer",
      message: { type: "fullscreenChanged", isFullscreen: isFullscreen() },
    });
  });

  const answers = {
    getEpisode: readEpisode,
    openNextEpisode,
    continueAfterEnd,
    takeAutoplay,
    isFullscreen,
    enterFullscreen,
    exitFullscreen,
  };

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!(message.type in answers)) return;

    Promise.resolve(answers[message.type]()).then(sendResponse);

    return true; // sendResponse is called later
  });
})();
