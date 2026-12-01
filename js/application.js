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
    colorsVariability: [3, 2.5, 2, 1.5, 1.2, 1, 1, 1, 1, 1, 1, 1],
    // maxColors: how far More colors can go on that board.
    boards: {
      5: { colors: 6, group: 3, pairs: 0.1, maxColors: 7 },
      6: { colors: 8, group: 3, pairs: 0.1, maxColors: 9 },
      7: { colors: 7, group: 4, pairs: 0.1, maxColors: 10 },
      8: { colors: 9, group: 4, pairs: 0.1, maxColors: 12 }
    },
    // Chances of a rainbow tile or a bomb instead of an ordinary tile, and
    // how many moves a bomb waits before it blows up.
    specials: { rainbow: 0.03, bomb: 0.02, bombTimer: 6 },
    // With the Timer setting on, new tiles also come on their own: every
    // `start` seconds at first, twice as often every `halfEvery` points,
    // but not more often than every `min` seconds.
    timer: { start: 5, min: 0.9, halfEvery: 300 },
    // With the More colors setting, a game starts with `from` colors fewer
    // than the board's usual count. The first new color joins at `first`
    // points, and each next one takes `step` points longer than the one
    // before (200, 500, 900, 1400 ...), up to the board's maxColors.
    colorsGrow: { from: -2, first: 200, step: 100 }
  };

  // Settings in the game (saved in the browser): on/off switches and choices.
  // Catch is off by default: a tile that catches on right next to a piece
  // can complete a group and burst a piece the player was still building.
  var SWITCHES = { sound: true, symbols: false, rainbow: true, timer: false, colors: true, "catch": false };
  // The first value is the default. With the system "reduce motion" setting
  // the default motion is Smooth (no wobble, no shake).
  var calm = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var CHOICES = {
    theme: ["neon", "soft", "flat", "round"],
    motion: calm ? ["smooth", "bounce", "jelly"] : ["bounce", "jelly", "smooth"],
    pairs: ["mixed", "same", "two"],
    bombs: ["squares", "random", "off"]
  };

  // Turns the config into { size, sizes, boards: { n: { weights, group } } }.
  function sanitize(config) {
    config = config || {};

    var weights = DEFAULTS.colorsVariability;
    if (Array.isArray(config.colorsVariability)) {
      var w = config.colorsVariability.slice(0, 12).map(Number);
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
    var timer = config.timer && typeof config.timer === "object" ? config.timer : {};
    var seconds = function (v, fallback) { return typeof v === "number" && v > 0 ? v : fallback; };
    var chance = function (v, fallback) { return typeof v === "number" && v >= 0 && v <= 1 ? v : fallback; };
    var grow = config.colorsGrow && typeof config.colorsGrow === "object" ? config.colorsGrow : {};
    var whole = function (v, fallback) { return Number.isInteger(v) ? v : fallback; };
    var legacy = grow.first === undefined && Number.isInteger(grow.every) && grow.every > 0;
    var result = {
      weights: weights,
      colorsGrow: {
        from: whole(grow.from, DEFAULTS.colorsGrow.from),
        // An older config gives only "every": a new color every so many points.
        first: legacy ? grow.every :
          (Number.isInteger(grow.first) && grow.first > 0 ? grow.first : DEFAULTS.colorsGrow.first),
        step: legacy ? 0 :
          (Number.isInteger(grow.step) && grow.step >= 0 ? grow.step : DEFAULTS.colorsGrow.step)
      },
      size: DEFAULTS.size,
      sizes: [],
      boards: {},
      specials: {
        rainbow: chance(specials.rainbow, DEFAULTS.specials.rainbow),
        bomb: chance(specials.bomb, DEFAULTS.specials.bomb),
        bombTimer: Number.isInteger(specials.bombTimer) && specials.bombTimer >= 1 ?
          specials.bombTimer : DEFAULTS.specials.bombTimer
      },
      timer: {
        start: seconds(timer.start, DEFAULTS.timer.start) * 1000,
        min: seconds(timer.min, DEFAULTS.timer.min) * 1000,
        halfEvery: seconds(timer.halfEvery, DEFAULTS.timer.halfEvery)
      }
    };
    Object.keys(boards).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) {
      var rule = boards[n] || {};
      if (!Number.isInteger(n) || n < 3 || n > 10) return;
      var colors = Number.isInteger(rule.colors) ? Math.max(1, Math.min(rule.colors, weights.length)) : weights.length;
      var group = Number.isInteger(rule.group) && rule.group >= 2 ? rule.group : 3;
      var pairs = typeof rule.pairs === "number" && rule.pairs > 0 ? Math.min(rule.pairs, 1) : 0;
      var upTo = Number.isInteger(grow.upTo) ? grow.upTo : 2;
      var maxColors = Number.isInteger(rule.maxColors) ? rule.maxColors : colors + upTo;
      maxColors = Math.max(colors, Math.min(maxColors, weights.length));
      var used = weights.slice(0, colors);
      if (!used.some(function (x) { return x > 0; })) return;
      result.sizes.push(n);
      result.boards[n] = { colors: used.length, group: group, pairs: pairs, maxColors: maxColors };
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
    // Rainbows and bombs used to share one "specials" switch.
    var specials = storage.getSetting("specials", true);
    Object.keys(SWITCHES).forEach(function (name) {
      settings[name] = storage.getSetting(name, name === "rainbow" ? specials : SWITCHES[name]);
    });
    Object.keys(CHOICES).forEach(function (name) {
      var fallback = name === "bombs" && !specials ? "off" : CHOICES[name][0];
      var value = storage.getSetting(name, fallback);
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
        game.setSpecials({ rainbow: settings.rainbow, bomb: settings.bombs });
        game.setTimerOn(settings.timer);
        game.setCatch(settings["catch"]);
        game.setColorsGrow(settings.colors);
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
    rules.specialsOn = { rainbow: settings.settings.rainbow, bomb: settings.settings.bombs };
    rules.timerOn = settings.settings.timer;
    rules.catchOn = settings.settings["catch"];
    rules.colorsGrowOn = settings.settings.colors;
    var game = root.tetraGame = new root.GameManager(rules, storage, actuator, input);
    settings.attach(game);

    // The timer waits while the page is hidden.
    document.addEventListener("visibilitychange", function () { game.pauseTimer(document.hidden); });
    game.pauseTimer(document.hidden);
  }

  var loaded = typeof fetch === "function" && location.protocol !== "file:" ?
    fetch("inicialization.json", { cache: "no-cache" })
      .then(function (response) { return response.ok ? response.json() : null; })
      .catch(function () { return null; }) :
    Promise.resolve(null);

  loaded.then(start);
})(this);
