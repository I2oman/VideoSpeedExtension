// Finds the skippable segments of the episode that a tab is playing.
// TheIntroDB has no search by title, so TVmaze turns the title into an ID first.
const SEARCH_URL = "https://api.tvmaze.com/search/shows";
const MEDIA_URL = "https://api.theintrodb.org/v4/media";
const SEGMENT_TYPES = ["recap", "intro", "credits", "preview"];
const MAX_DURATION_MISMATCH = 60; // seconds
const MAX_OPEN_ENDED_LENGTH = 600; // seconds
const EPISODE_ATTEMPTS = 5; // one per second

const cache = new Map(); // url -> promise of the parsed response

// Resolves to null for a 404, which both APIs use for "nothing found"
function fetchJson(url) {
  if (!cache.has(url)) {
    const request = fetch(url).then((response) => {
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`${response.status} from ${url}`);

      return response.json();
    });

    request.catch(() => cache.delete(url));
    cache.set(url, request);
  }

  return cache.get(url);
}

// Query parameters that identify the show, best first
async function findShowIds(title) {
  const results =
    (await fetchJson(`${SEARCH_URL}?${new URLSearchParams({ q: title })}`)) ??
    [];
  const shows = results.map((result) => result.show);
  const show =
    shows.find(({ name }) => name.toLowerCase() === title.toLowerCase()) ??
    shows[0];
  const { thetvdb, imdb } = show?.externals ?? {};

  return [thetvdb && { tvdb_id: thetvdb }, imdb && { imdb_id: imdb }].filter(
    Boolean,
  );
}

async function fetchMedia({ title, season, episode }, duration) {
  for (const id of await findShowIds(title)) {
    const query = new URLSearchParams({
      ...id,
      season,
      episode,
      duration_ms: Math.round(duration) * 1000,
      details: true, // adds group_duration_ms
    });
    const media = await fetchJson(`${MEDIA_URL}?${query}`);

    if (media) return media;
  }

  return null;
}

// Segments in seconds, sorted by start, that make sense for this very video
function toSegments(media, duration) {
  const expected = media.group_duration_ms / 1000;
  // Some videos hold two episodes or another cut. Times near the start may still
  // fit then, but the ending is as far from the end as in the expected video.
  const difference = duration - expected;
  const isOtherCut = expected && Math.abs(difference) > MAX_DURATION_MISMATCH;

  return SEGMENT_TYPES.flatMap((type) =>
    (media[type] ?? []).map(({ start_ms, end_ms }) => {
      const start = (start_ms ?? 0) / 1000;
      const isEnding = type === "credits" || type === "preview";
      const shift = isOtherCut && isEnding ? difference : 0;

      return {
        type,
        start: start + shift,
        end:
          end_ms === null
            ? duration
            : Math.min(end_ms / 1000 + shift, duration),
        openEnded: end_ms === null,
        // "Credits" early in another cut can't be placed
        isMisplaced: shift !== 0 && start < expected / 2,
      };
    }),
  )
    .filter(({ start, end, openEnded, isMisplaced }) => {
      if (isMisplaced || end - start < 1) return false;

      return !openEnded || end - start <= MAX_OPEN_ENDED_LENGTH;
    })
    .sort((a, b) => a.start - b.start);
}

// Lets player.js ask uakino.js or rezka.js, which may be in another frame
function askPage(tabId, type) {
  return chrome.tabs.sendMessage(tabId, { type }, { frameId: 0 });
}

// The player can be ready before the page around it has its episode list
async function getEpisode(tabId) {
  for (let attempt = 1; attempt <= EPISODE_ATTEMPTS; attempt++) {
    const episode = await askPage(tabId, "getEpisode");

    if (episode) return episode;

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  return null;
}

async function getSegments(tabId, duration) {
  const episode = await getEpisode(tabId);
  const media = episode && (await fetchMedia(episode, duration));

  return media ? toSegments(media, duration) : [];
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  let answer;

  if (message.type === "getSegments") {
    answer = getSegments(tabId, message.duration).catch((error) => {
      console.log("Can't get skippable segments:", error.message);
      return [];
    });
  } else if (message.type === "askPage") {
    answer = askPage(tabId, message.question).catch(() => null);
  } else if (message.type === "tellPlayer") {
    // To every frame of the tab: the page doesn't know the player's
    answer = chrome.tabs.sendMessage(tabId, message.message).catch(() => null);
  } else {
    return;
  }

  answer.then(sendResponse);

  return true; // sendResponse is called later
});
