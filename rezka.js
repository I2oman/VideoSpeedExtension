// Runs on rezka.ag pages. The video is part of the page itself, so player.js runs
// here as well. This tells it which episode it is and opens the next one.
(() => {
  const CHECK_INTERVAL = 100; // ms
  const SITE_NEXT_TIMEOUT = 8000; // ms for the site to prepare the next episode

  function findActiveItem() {
    return document.querySelector(
      "#simple-episodes-tabs .b-simple_episode__item.active",
    );
  }

  // Within the season, like the site itself
  function findNextItem() {
    const next = findActiveItem()?.nextElementSibling;

    return next?.matches(".b-simple_episode__item") ? next : null;
  }

  // "Серия 1-2" is a video with both episodes and counts as the first one
  function readEpisode() {
    const active = findActiveItem();
    const title = document
      .querySelector(".b-content__main .b-post__origtitle")
      ?.textContent.split(" / ")[0]
      .replace(/\(\d{4}\)/, "")
      .trim();
    const season = Number(active?.dataset.season_id);
    const episode = Number(active?.dataset.episode_id);

    if (!title || !season || !episode) return null;

    return { title, season, episode, hasNext: findNextItem() !== null };
  }

  // When an episode ends, the site loads the next one, then shows a button that
  // clicks itself after a countdown. The button does nothing before that.
  // Resolves to null if there is no button, as when this is turned off.
  function waitForSiteButton() {
    const giveUpAt = Date.now() + SITE_NEXT_TIMEOUT;

    return new Promise((resolve) => {
      const timer = setInterval(() => {
        const button = document.querySelector(
          "#play-next-episode-loader.done ~ #play-next-episode .b-player__next_episode_loader",
        );

        if (!button && Date.now() < giveUpAt) return;

        clearInterval(timer);
        resolve(button);
      }, CHECK_INTERVAL);
    });
  }

  // Clicking an episode in the list may load a new page and leave fullscreen
  function clickNextItem() {
    const video = document.querySelector("#cdnplayer video");

    video?.addEventListener("loadedmetadata", () => video.play(), {
      once: true,
    });
    findNextItem()?.click();
  }

  // Goes to the end of the video, but doesn't wait for the countdown there
  function openNextEpisode() {
    const active = findActiveItem();
    const video = document.querySelector("#cdnplayer video");

    if (!video || !findNextItem()) return false;

    video.currentTime = video.duration - 0.1;
    video.play();
    waitForSiteButton().then((button) => {
      if (button) {
        button.click();
      } else if (findActiveItem() === active) {
        clickNextItem();
      }
    });

    return true;
  }

  // The site's countdown goes on by itself and can be cancelled
  async function continueAfterEnd() {
    const ended = findActiveItem();
    const button = await waitForSiteButton();

    if (!button && findActiveItem() === ended) clickNextItem();
  }

  const answers = {
    getEpisode: readEpisode,
    openNextEpisode,
    continueAfterEnd,
  };

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type in answers) sendResponse(answers[message.type]());
  });
})();
