// Saves the chosen board size and, for every size, the current game and the
// best score. Falls back to memory when the browser blocks localStorage.
(function (root) {
  "use strict";

  var memory = {
    data: {},
    getItem: function (key) {
      return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : null;
    },
    setItem: function (key, value) { this.data[key] = String(value); },
    removeItem: function (key) { delete this.data[key]; }
  };

  function pickStorage() {
    try {
      var storage = root.localStorage;
      storage.setItem("tetra.test", "1");
      storage.removeItem("tetra.test");
      return storage;
    } catch (error) {
      return memory;
    }
  }

  function LocalStorageManager() {
    this.storage = pickStorage();
  }

  LocalStorageManager.prototype.read = function (key) {
    try {
      var value = this.storage.getItem(key);
      return value === null ? null : JSON.parse(value);
    } catch (error) {
      return null;
    }
  };

  LocalStorageManager.prototype.write = function (key, value) {
    try {
      this.storage.setItem(key, JSON.stringify(value));
    } catch (error) {
      // Quota exceeded or storage revoked: the game keeps working without saving.
    }
  };

  LocalStorageManager.prototype.remove = function (key) {
    try {
      this.storage.removeItem(key);
    } catch (error) { /* ignore */ }
  };

  LocalStorageManager.prototype.getSize = function () {
    return this.read("tetra.size");
  };

  LocalStorageManager.prototype.setSize = function (size) {
    this.write("tetra.size", size);
  };

  LocalStorageManager.prototype.getSetting = function (name, fallback) {
    var value = this.read("tetra.setting." + name);
    return typeof value === typeof fallback ? value : fallback;
  };

  LocalStorageManager.prototype.setSetting = function (name, value) {
    this.write("tetra.setting." + name, value);
  };

  LocalStorageManager.prototype.getBestScore = function (size) {
    var best = Number(this.read("tetra.best." + size));
    return isFinite(best) && best > 0 ? best : 0;
  };

  LocalStorageManager.prototype.setBestScore = function (size, score) {
    this.write("tetra.best." + size, score);
  };

  LocalStorageManager.prototype.getGameState = function (size) {
    return this.read("tetra.game." + size);
  };

  LocalStorageManager.prototype.setGameState = function (size, state) {
    this.write("tetra.game." + size, state);
  };

  LocalStorageManager.prototype.clearGameState = function (size) {
    this.remove("tetra.game." + size);
  };

  root.LocalStorageManager = LocalStorageManager;
})(this);
