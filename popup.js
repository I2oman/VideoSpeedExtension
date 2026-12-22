const STRETCH = 1.45; // width of the squashed thumb, relative to its resting width
const PRESS_MS = 160;
const SLIDE_MS = 420; // for a move of SLIDE_STEPS options
const SLIDE_STEPS = 3;

const toggle = document.querySelector(".speed-toggle");
const thumb = document.querySelector(".thumb");
const options = [...toggle.querySelectorAll(".speed-option")];
const inputs = options.map((option) => option.querySelector("input"));
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

let selectedIndex = -1;
let animation = null;

// Dark copies of the labels, revealed only where the thumb is
options.forEach((option) => {
  const copy = document.createElement("div");
  copy.className = "speed-option";
  copy.textContent = option.textContent.trim();
  thumb.append(copy);
});

const thumbRadius = getComputedStyle(thumb).borderTopLeftRadius;

function clip(left, width) {
  const top = options[0].offsetTop;
  const right = toggle.clientWidth - left - width;

  return `inset(${top}px ${right}px ${top}px ${left}px round ${thumbRadius})`;
}

function restingClip(index) {
  const { offsetLeft, offsetWidth } = options[index];

  return clip(offsetLeft, offsetWidth);
}

// Squashed thumb that keeps one edge in place and grows towards the other side
function stretchedClip(index, growRight) {
  const { offsetLeft, offsetWidth } = options[index];
  const width = offsetWidth * STRETCH;

  return clip(growRight ? offsetLeft : offsetLeft + offsetWidth - width, width);
}

// Animates from wherever the thumb is right now, even in the middle of a move
function animateThumb(keyframes, duration) {
  if (animation) {
    animation.commitStyles();
    animation.cancel();
  }

  animation = thumb.animate(keyframes, {
    duration: reducedMotion.matches ? 0 : duration,
    fill: "forwards",
  });
}

function pressTowards(index) {
  if (selectedIndex < 0) return;

  const growRight =
    index === selectedIndex
      ? selectedIndex < options.length / 2
      : index > selectedIndex;

  animateThumb(
    [{ clipPath: stretchedClip(selectedIndex, growRight), easing: "ease-out" }],
    PRESS_MS,
  );
}

function settleThumb() {
  if (selectedIndex < 0) return;

  animateThumb([{ clipPath: restingClip(selectedIndex) }], PRESS_MS);
}

// Longer moves take longer, but by less than the distance grows, so short ones
// feel snappy and long ones neither rush nor drag
function slideDuration(steps) {
  return SLIDE_MS * Math.sqrt(steps / SLIDE_STEPS);
}

function selectOption(index) {
  const previousIndex = selectedIndex;

  if (index === previousIndex) return;

  selectedIndex = index;
  inputs.forEach((input, i) => (input.checked = i === index));
  thumb.classList.toggle("visible", index >= 0);

  if (index < 0) return;

  if (previousIndex < 0) {
    thumb.style.clipPath = restingClip(index);
    return;
  }

  // Slide while squashed, reach the far edge, then shrink back to rest
  animateThumb(
    [
      { easing: "cubic-bezier(0.3, 0, 0.2, 1)", offset: 0 },
      {
        clipPath: stretchedClip(index, index < previousIndex),
        easing: "cubic-bezier(0.3, 0, 0.2, 1)",
        offset: 0.6,
      },
      { clipPath: restingClip(index), offset: 1 },
    ],
    slideDuration(Math.abs(index - previousIndex)),
  );
}

async function getActiveTabId() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  return tab.id;
}

// Runs a function in the active tab; null when the page doesn't allow it
async function runInActiveTab(func, args = []) {
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: await getActiveTabId() },
      func,
      args,
    });

    return injection.result;
  } catch (error) {
    console.log("Can't control videos on this page:", error.message);
    return null;
  }
}

options.forEach((option, index) => {
  option.addEventListener("pointerdown", (event) => {
    if (event.button === 0) pressTowards(index);
  });

  inputs[index].addEventListener("change", () => {
    selectOption(index);
    runInActiveTab(setVideoSpeed, [Number(inputs[index].value)]);
  });
});

// Fires before "change", which then takes over if a new speed was picked
window.addEventListener("pointerup", settleThumb);
window.addEventListener("pointercancel", settleThumb);

runInActiveTab(getCurrentVideoSpeed).then((speed) => {
  // Don't override a speed picked while this was loading
  if (speed === null || selectedIndex >= 0) return;

  selectOption(inputs.findIndex((input) => Number(input.value) === speed));
});

// Automatic skipping: player.js reads these settings
const skipToggle = document.querySelector(".skip-toggle");
const skipPanel = document.querySelector(".skip-panel");
const skipInputs = [...skipPanel.querySelectorAll("input")];

skipToggle.addEventListener("click", () => {
  const open = skipPanel.inert;

  skipPanel.inert = !open;
  skipToggle.setAttribute("aria-expanded", open);
});

chrome.storage.sync.get("autoSkip").then(({ autoSkip = {} }) => {
  skipInputs.forEach((input) => (input.checked = autoSkip[input.name] === true));
  showEpisode();
});

skipPanel.addEventListener("change", () => {
  chrome.storage.sync.set({
    autoSkip: Object.fromEntries(
      skipInputs.map((input) => [input.name, input.checked]),
    ),
  });
  showEpisode();
});

// Episode on uakino.best or rezka.ag and what can be skipped in it
const episodeCard = document.querySelector(".episode-card");
const episodeTitle = document.querySelector(".episode-title");
const episodeNumber = document.querySelector(".episode-number");
const episodeSegments = document.querySelector(".episode-segments");

function formatTime(seconds) {
  const whole = Math.floor(seconds);
  const parts = [Math.floor(whole / 60) % 60, whole % 60];
  const hours = Math.floor(whole / 3600);

  if (hours > 0) parts.unshift(hours);

  return parts
    .map((part, i) => (i === 0 ? part : String(part).padStart(2, "0")))
    .join(":");
}

// "Recap 0:00–0:59 · Intro 5:26–5:56", with the automatically skipped ones highlighted
function describeSegments(segments) {
  return segments.flatMap(({ type, start, end }, i) => {
    const text = document.createElement("span");

    text.className = "segment";
    text.textContent = `${type[0].toUpperCase()}${type.slice(1)} ${formatTime(start)}–${formatTime(end)}`;
    text.classList.toggle(
      "auto",
      skipInputs.some((input) => input.name === type && input.checked),
    );

    return i === 0 ? [text] : [" · ", text];
  });
}

function describePlayer(status) {
  if (!status?.started) return ["Start the video to see skip times"];
  if (status.loading) return ["Loading skip times…"];
  if (status.segments.length === 0) return ["No skip times for this episode"];

  return describeSegments(status.segments);
}

async function showEpisode() {
  let episode;
  let status;

  try {
    const tabId = await getActiveTabId();

    episode = await chrome.tabs.sendMessage(
      tabId,
      { type: "getEpisode" },
      { frameId: 0 },
    );
    // Reaches every frame, but only the player answers
    status = await chrome.tabs.sendMessage(tabId, { type: "getPlayerStatus" });
  } catch {
    episodeCard.hidden = true; // nobody listens: not a supported site
    return;
  }

  episodeTitle.textContent = episode?.title ?? "No episode on this page";
  episodeNumber.textContent = episode
    ? `, season ${episode.season}, episode ${episode.episode}`
    : "";
  episodeSegments.replaceChildren(
    ...(episode ? describePlayer(status) : ["Skip settings"]),
  );
  episodeCard.hidden = false;
}

setInterval(showEpisode, 1000);

// Injected into the page to get the current video speed
function getCurrentVideoSpeed() {
  const speedAfterAd = window.__getSpeedAfterAd?.() ?? null;

  if (speedAfterAd !== null) return speedAfterAd;

  return document.querySelector("video")?.playbackRate ?? null;
}

// Injected into the page to set the video speed
function setVideoSpeed(speed) {
  if (window.__setSpeedAfterAd?.(speed)) return;

  document.querySelectorAll("video").forEach((video) => {
    video.playbackRate = speed;
  });
}
