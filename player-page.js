// Runs in the page's own world of the ashdi.vip player that uakino.best embeds,
// the only place where the player's own code can be reached or changed.
// Talks to player.js through events on the document.
(() => {
  const isOnUakino = [...location.ancestorOrigins].some((origin) =>
    /^https?:\/\/([^/]+\.)?uakino\.best$/.test(origin),
  );

  if (!isOnUakino) return;

  document.addEventListener("video-speed:play", () => {
    window.player?.api?.("play");
  });

  // Fullscreen started in here ends when the next episode loads, and Chrome only
  // allows a new one after a click. So the page around the player goes
  // fullscreen instead, while the player is told that it did so itself.
  const nativeRequest = Element.prototype.requestFullscreen;
  let fullscreenElement = null;
  let request = null; // { element, options, resolve, reject }

  function requestFullscreen(options) {
    return new Promise((resolve, reject) => {
      request = { element: this, options, resolve, reject };
      document.dispatchEvent(new Event("video-speed:enter-fullscreen"));
    });
  }

  function exitFullscreen() {
    document.dispatchEvent(new Event("video-speed:exit-fullscreen"));

    return Promise.resolve();
  }

  function setFullscreen(isFullscreen) {
    const wasFullscreen = fullscreenElement !== null;

    if (isFullscreen) {
      fullscreenElement =
        request?.element ?? fullscreenElement ?? document.documentElement;
      request?.resolve();
      request = null;
    } else {
      fullscreenElement = null;
    }

    if (isFullscreen !== wasFullscreen) {
      document.dispatchEvent(new Event("fullscreenchange"));
    }
  }

  document.addEventListener("video-speed:fullscreen", ({ detail }) => {
    setFullscreen(detail);
  });

  // A new episode loaded while the page was fullscreen. The player only updates
  // its button if it asks for fullscreen itself, which is granted right away.
  document.addEventListener("video-speed:restore-fullscreen", () => {
    window.player?.api?.("fullscreen");
  });

  // The page couldn't do it: fall back to what the player wanted to do
  document.addEventListener("video-speed:fullscreen-refused", () => {
    if (!request) return;

    const { element, options, resolve, reject } = request;

    request = null;
    nativeRequest.call(element, options).then(resolve, reject);
  });

  function overrideGetter(name, get) {
    const native = Object.getOwnPropertyDescriptor(Document.prototype, name);

    if (!native) return;

    Object.defineProperty(Document.prototype, name, {
      ...native,
      get() {
        return get() || native.get.call(this);
      },
    });
  }

  Element.prototype.requestFullscreen = requestFullscreen;
  Element.prototype.webkitRequestFullscreen = requestFullscreen;
  Element.prototype.webkitRequestFullScreen = requestFullscreen;

  ["exitFullscreen", "webkitExitFullscreen", "webkitCancelFullScreen"].forEach(
    (name) => {
      const native = Document.prototype[name];

      Document.prototype[name] = function () {
        return fullscreenElement ? exitFullscreen() : native.call(this);
      };
    },
  );

  [
    "fullscreenElement",
    "webkitFullscreenElement",
    "webkitCurrentFullScreenElement",
  ].forEach((name) => overrideGetter(name, () => fullscreenElement));
  ["fullscreen", "webkitIsFullScreen"].forEach((name) =>
    overrideGetter(name, () => fullscreenElement !== null),
  );
})();
