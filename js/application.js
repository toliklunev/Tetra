// Reads inicialization.json and starts the game. If the file can't be read
// (for example when index.html is opened straight from disk), the defaults
// below are used. Also wires up the settings and the offline app.
(function (root) {
  "use strict";

  // Bigger boards need more colors or bigger groups, otherwise the game
  // never ends there. "double" is the chance that two tiles come at once.
  var DEFAULTS = {
    size: 5,
    colorsVariability: [5, 3, 2, 1.5, 1, 1, 1, 1, 1, 1],
    boards: {
      4: { colors: 6, group: 3, double: 0.1 },
      5: { colors: 6, group: 3, double: 0.1 },
      6: { colors: 8, group: 3, double: 0.1 },
      7: { colors: 7, group: 4, double: 0.1 },
      8: { colors: 9, group: 4, double: 0.1 }
    }
  };

  // Turns the config into { size, sizes, boards: { n: { weights, group } } }.
  function sanitize(config) {
    config = config || {};

    var weights = DEFAULTS.colorsVariability;
    if (Array.isArray(config.colorsVariability)) {
      var w = config.colorsVariability.slice(0, 10).map(Number);
      if (w.length && w.every(function (x) { return x >= 0; }) && w.some(function (x) { return x > 0; })) {
        weights = w;
      }
    }

    var boards = config.boards && typeof config.boards === "object" ? config.boards : null;
    if (!boards && Array.isArray(config.sizes)) {
      // Older config: a plain list of sizes, all with the same rules.
      boards = {};
      config.sizes.forEach(function (n) { boards[n] = { colors: weights.length, group: 3 }; });
    }
    boards = boards || DEFAULTS.boards;

    var result = { size: DEFAULTS.size, sizes: [], boards: {} };
    Object.keys(boards).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) {
      var rule = boards[n] || {};
      if (!Number.isInteger(n) || n < 3 || n > 10) return;
      var colors = Number.isInteger(rule.colors) ? Math.max(1, Math.min(rule.colors, weights.length)) : weights.length;
      var group = Number.isInteger(rule.group) && rule.group >= 2 ? rule.group : 3;
      var double = typeof rule.double === "number" && rule.double > 0 ? Math.min(rule.double, 1) : 0;
      var used = weights.slice(0, colors);
      if (!used.some(function (x) { return x > 0; })) return;
      result.sizes.push(n);
      result.boards[n] = { weights: used, group: group, double: double };
    });

    if (!result.sizes.length) return sanitize(DEFAULTS);
    if (Number.isInteger(config.size) && result.boards[config.size]) {
      result.size = config.size;
    } else if (!result.boards[result.size]) {
      result.size = result.sizes[0];
    }
    return result;
  }

  function setupSettings(storage, input, sound) {
    var settings = {
      sound: storage.getSetting("sound", true),
      symbols: storage.getSetting("symbols", false)
    };

    function apply() {
      document.body.classList.toggle("show-symbols", settings.symbols);
      Object.keys(settings).forEach(function (name) {
        var button = document.querySelector("[data-setting=" + name + "]");
        if (button) button.setAttribute("aria-pressed", settings[name] ? "true" : "false");
      });
    }

    input.on("toggle", function (name) {
      if (!settings.hasOwnProperty(name)) return;
      settings[name] = !settings[name];
      storage.setSetting(name, settings[name]);
      if (name === "sound") sound.setEnabled(settings.sound);
      apply();
    });

    // Audio may only start after the user does something on the page.
    input.on("gesture", function () { sound.unlock(); });

    sound.enabled = settings.sound;
    apply();
  }

  // Offline play and "Install app".
  function setupApp(input) {
    var secure = location.protocol === "https:" || location.hostname === "localhost" ||
      location.hostname === "127.0.0.1";
    if (secure && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("sw.js").catch(function () { /* offline mode unavailable */ });
    }

    var installButton = document.querySelector("[data-action=install]");
    var deferred = null;

    root.addEventListener("beforeinstallprompt", function (event) {
      event.preventDefault();
      deferred = event;
      installButton.hidden = false;
    });

    root.addEventListener("appinstalled", function () {
      deferred = null;
      installButton.hidden = true;
    });

    input.on("install", function () {
      if (!deferred) return;
      deferred.prompt();
      deferred.userChoice.then(function () {
        deferred = null;
        installButton.hidden = true;
      });
    });
  }

  function start(config) {
    var storage = new root.LocalStorageManager();
    var input = new root.KeyboardInputManager({ board: document.querySelector(".board") });
    var sound = new root.SoundManager(false);

    setupSettings(storage, input, sound);
    setupApp(input);

    root.tetraGame = new root.GameManager(
      sanitize(config),
      storage,
      new root.HTMLActuator(sound),
      input
    );
  }

  var loaded = typeof fetch === "function" && location.protocol !== "file:" ?
    fetch("inicialization.json", { cache: "no-cache" })
      .then(function (response) { return response.ok ? response.json() : null; })
      .catch(function () { return null; }) :
    Promise.resolve(null);

  loaded.then(start);
})(this);
