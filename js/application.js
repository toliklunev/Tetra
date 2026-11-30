// Reads inicialization.json and starts the game. If the file can't be read
// (for example when index.html is opened straight from disk), the defaults
// below are used. Also wires up the settings and the offline app.
(function (root) {
  "use strict";

  // Bigger boards need more colors or bigger groups, otherwise the game
  // never ends there. "pairs" is the chance that a pair of tiles comes
  // instead of a single tile (what kind of pair is a setting in the game).
  var DEFAULTS = {
    size: 5,
    colorsVariability: [5, 3, 2, 1.5, 1, 1, 1, 1, 1, 1],
    boards: {
      4: { colors: 6, group: 3, pairs: 0.1 },
      5: { colors: 6, group: 3, pairs: 0.1 },
      6: { colors: 8, group: 3, pairs: 0.1 },
      7: { colors: 7, group: 4, pairs: 0.1 },
      8: { colors: 9, group: 4, pairs: 0.1 }
    },
    // Chances of a rainbow tile or a bomb instead of an ordinary tile, and
    // how many moves a bomb waits before it blows up.
    specials: { rainbow: 0.03, bomb: 0.02, bombTimer: 6 }
  };

  // Settings in the game (saved in the browser): on/off switches and choices.
  var SWITCHES = { sound: true, symbols: false, specials: true };
  var CHOICES = {
    theme: ["soft", "flat", "round", "neon"],
    motion: ["jelly", "smooth", "bounce"],
    pairs: ["same", "two", "mixed"]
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

    var specials = config.specials && typeof config.specials === "object" ? config.specials : {};
    var chance = function (v, fallback) { return typeof v === "number" && v >= 0 && v <= 1 ? v : fallback; };
    var result = {
      size: DEFAULTS.size,
      sizes: [],
      boards: {},
      specials: {
        rainbow: chance(specials.rainbow, DEFAULTS.specials.rainbow),
        bomb: chance(specials.bomb, DEFAULTS.specials.bomb),
        bombTimer: Number.isInteger(specials.bombTimer) && specials.bombTimer >= 1 ?
          specials.bombTimer : DEFAULTS.specials.bombTimer
      }
    };
    Object.keys(boards).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) {
      var rule = boards[n] || {};
      if (!Number.isInteger(n) || n < 3 || n > 10) return;
      var colors = Number.isInteger(rule.colors) ? Math.max(1, Math.min(rule.colors, weights.length)) : weights.length;
      var group = Number.isInteger(rule.group) && rule.group >= 2 ? rule.group : 3;
      var pairs = typeof rule.pairs === "number" && rule.pairs > 0 ? Math.min(rule.pairs, 1) : 0;
      var used = weights.slice(0, colors);
      if (!used.some(function (x) { return x > 0; })) return;
      result.sizes.push(n);
      result.boards[n] = { weights: used, group: group, pairs: pairs };
    });

    if (!result.sizes.length) return sanitize(DEFAULTS);
    if (Number.isInteger(config.size) && result.boards[config.size]) {
      result.size = config.size;
    } else if (!result.boards[result.size]) {
      result.size = result.sizes[0];
    }
    return result;
  }

  // Reads the saved settings, keeps the buttons in sync and applies changes
  // to the page, the sound, the drawing and the game.
  function setupSettings(storage, input, sound, actuator) {
    var settings = {};
    Object.keys(SWITCHES).forEach(function (name) {
      settings[name] = storage.getSetting(name, SWITCHES[name]);
    });
    Object.keys(CHOICES).forEach(function (name) {
      var value = storage.getSetting(name, CHOICES[name][0]);
      settings[name] = CHOICES[name].indexOf(value) !== -1 ? value : CHOICES[name][0];
    });
    var game = null;

    function apply() {
      var body = document.body;
      body.classList.toggle("show-symbols", settings.symbols);
      CHOICES.theme.forEach(function (t) { body.classList.toggle("theme-" + t, settings.theme === t); });
      actuator.setMotion(settings.motion);
      sound.enabled = settings.sound;
      if (game) {
        game.setPairKind(settings.pairs);
        game.setSpecials(settings.specials);
      }
      Object.keys(SWITCHES).forEach(function (name) {
        var button = document.querySelector("[data-action=toggle][data-setting=" + name + "]");
        if (button) button.setAttribute("aria-pressed", settings[name] ? "true" : "false");
      });
      Array.prototype.forEach.call(document.querySelectorAll("[data-action=choose]"), function (button) {
        var name = button.getAttribute("data-setting");
        button.setAttribute("aria-pressed", settings[name] === button.getAttribute("data-value") ? "true" : "false");
      });
    }

    input.on("toggle", function (name) {
      if (!SWITCHES.hasOwnProperty(name)) return;
      settings[name] = !settings[name];
      storage.setSetting(name, settings[name]);
      if (name === "sound") sound.setEnabled(settings.sound);
      apply();
    });

    input.on("choose", function (choice) {
      if (!CHOICES[choice.setting] || CHOICES[choice.setting].indexOf(choice.value) === -1) return;
      settings[choice.setting] = choice.value;
      storage.setSetting(choice.setting, choice.value);
      apply();
    });

    // Audio may only start after the user does something on the page.
    input.on("gesture", function () { sound.unlock(); });

    apply();
    return {
      settings: settings,
      attach: function (g) { game = g; apply(); }
    };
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
    var actuator = new root.HTMLActuator(sound);

    var settings = setupSettings(storage, input, sound, actuator);
    setupApp(input);

    var rules = sanitize(config);
    rules.pairKind = settings.settings.pairs;
    rules.specialsOn = settings.settings.specials;
    root.tetraGame = new root.GameManager(rules, storage, actuator, input);
    settings.attach(root.tetraGame);
  }

  var loaded = typeof fetch === "function" && location.protocol !== "file:" ?
    fetch("inicialization.json", { cache: "no-cache" })
      .then(function (response) { return response.ok ? response.json() : null; })
      .catch(function () { return null; }) :
    Promise.resolve(null);

  loaded.then(start);
})(this);
