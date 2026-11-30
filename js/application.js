// Reads inicialization.json and starts the game. If the file can't be read
// (for example when index.html is opened straight from disk), the defaults
// below are used.
(function (root) {
  "use strict";

  var DEFAULTS = {
    size: 5,
    sizes: [4, 5, 6, 7, 8],
    colorsVariability: [5, 3, 2, 1.5, 1, 1]
  };

  function sanitize(config) {
    var result = {
      size: DEFAULTS.size,
      sizes: DEFAULTS.sizes.slice(),
      colorsVariability: DEFAULTS.colorsVariability.slice()
    };
    if (!config) return result;

    if (Array.isArray(config.sizes)) {
      var sizes = config.sizes.filter(function (n) {
        return Number.isInteger(n) && n >= 3 && n <= 10;
      });
      if (sizes.length) result.sizes = sizes;
    }
    if (Number.isInteger(config.size) && result.sizes.indexOf(config.size) !== -1) {
      result.size = config.size;
    } else if (result.sizes.indexOf(result.size) === -1) {
      result.size = result.sizes[0];
    }
    if (Array.isArray(config.colorsVariability)) {
      var weights = config.colorsVariability.slice(0, 10).map(Number);
      if (weights.length && weights.every(function (w) { return w >= 0; }) &&
          weights.some(function (w) { return w > 0; })) {
        result.colorsVariability = weights;
      }
    }
    return result;
  }

  function start(config) {
    var input = new root.KeyboardInputManager({
      board: document.querySelector(".board"),
      restartButton: document.querySelector("[data-action=restart]")
    });
    root.tetraInput = input;
    root.tetraGame = new root.GameManager(
      sanitize(config),
      new root.LocalStorageManager(),
      new root.HTMLActuator(),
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
