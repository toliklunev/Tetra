// Game state: the current board, score, undo history and saving.
// Rules live in game_logic.js, drawing in html_actuator.js.
(function (root) {
  "use strict";

  var Logic = root.TetraLogic;
  var START_TILES = 2;
  var MAX_COLOR = 10; // colors that have styles in main.css

  function GameManager(config, storage, actuator, input) {
    this.sizes = config.sizes;
    this.weights = config.colorsVariability;
    this.storage = storage;
    this.actuator = actuator;
    this.histories = {}; // undo stacks per board size, kept in memory

    input.on("move", this.move.bind(this));
    input.on("undo", this.undo.bind(this));
    input.on("restart", this.restart.bind(this));
    input.on("size", this.setSize.bind(this));

    var saved = storage.getSize();
    this.size = this.sizes.indexOf(saved) !== -1 ? saved : config.size;
    this.load("init");
  }

  GameManager.prototype.history = function () {
    if (!this.histories[this.size]) this.histories[this.size] = [];
    return this.histories[this.size];
  };

  // Load the saved game for the current size, or start a new one.
  GameManager.prototype.load = function (reason) {
    var saved = this.validState(this.storage.getGameState(this.size));
    this.state = saved || this.freshState();
    this.state.over = !Logic.canMove(this.size, this.state.tiles);
    this.bestAtStart = this.storage.getBestScore(this.size);
    this.render({ type: reason });
  };

  GameManager.prototype.freshState = function () {
    var state = { tiles: [], score: 0, over: false, nextId: 1 };
    for (var i = 0; i < START_TILES; i++) {
      var spawn = Logic.chooseSpawn(this.size, state.tiles, this.weights);
      if (spawn) {
        state.tiles.push({ id: state.nextId++, x: spawn.x, y: spawn.y, color: spawn.color });
      }
    }
    return state;
  };

  GameManager.prototype.validState = function (state) {
    var size = this.size;
    if (!state || !Array.isArray(state.tiles) || state.over) return null;

    var taken = {};
    var ok = state.tiles.every(function (t) {
      var valid = t && Number.isInteger(t.id) && Number.isInteger(t.x) && Number.isInteger(t.y) &&
        t.x >= 0 && t.y >= 0 && t.x < size && t.y < size &&
        Number.isInteger(t.color) && t.color >= 1 && t.color <= MAX_COLOR &&
        !taken[t.x + ":" + t.y];
      taken[t.x + ":" + t.y] = true;
      return valid;
    });
    if (!ok) return null;

    var maxId = state.tiles.reduce(function (m, t) { return Math.max(m, t.id); }, 0);
    return {
      tiles: state.tiles.map(function (t) { return { id: t.id, x: t.x, y: t.y, color: t.color }; }),
      score: Number.isFinite(state.score) && state.score > 0 ? state.score : 0,
      over: false,
      nextId: maxId + 1
    };
  };

  GameManager.prototype.move = function (direction) {
    var state = this.state;
    if (state.over) return;

    var positions = Logic.slide(this.size, state.tiles, direction);
    if (!Logic.moved(state.tiles, positions)) {
      this.actuator.nudge(direction);
      return;
    }

    this.history().push(this.snapshot());

    var slid = state.tiles.map(function (t) {
      var p = positions.get(t.id);
      return { id: t.id, x: p.x, y: p.y, color: t.color };
    });

    var groups = Logic.findGroups(this.size, slid).map(function (tiles) {
      return { tiles: tiles, color: tiles[0].color, points: Logic.groupPoints(tiles.length) };
    });
    var cleared = new Set();
    groups.forEach(function (g) {
      g.tiles.forEach(function (t) { cleared.add(t.id); });
    });

    var tiles = slid.filter(function (t) { return !cleared.has(t.id); });
    var points = groups.reduce(function (s, g) { return s + g.points; }, 0);

    var spawn = Logic.chooseSpawn(this.size, tiles, this.weights);
    var spawned = null;
    if (spawn) {
      spawned = { id: state.nextId++, x: spawn.x, y: spawn.y, color: spawn.color };
      tiles.push(spawned);
    }

    state.tiles = tiles;
    state.score += points;
    state.over = !Logic.canMove(this.size, tiles);

    this.render({
      type: "move",
      direction: direction,
      slid: slid,
      groups: groups,
      spawned: spawned,
      points: points
    });
  };

  GameManager.prototype.snapshot = function () {
    return {
      tiles: this.state.tiles.map(function (t) { return { id: t.id, x: t.x, y: t.y, color: t.color }; }),
      score: this.state.score
    };
  };

  GameManager.prototype.undo = function () {
    var previous = this.history().pop();
    if (!previous) {
      this.actuator.nudge(null);
      return;
    }
    this.state.tiles = previous.tiles;
    this.state.score = previous.score;
    this.state.over = false;
    this.render({ type: "undo" });
  };

  GameManager.prototype.restart = function () {
    this.histories[this.size] = [];
    this.storage.clearGameState(this.size);
    this.state = this.freshState();
    this.bestAtStart = this.storage.getBestScore(this.size);
    this.render({ type: "new" });
  };

  GameManager.prototype.setSize = function (size) {
    if (size === this.size || this.sizes.indexOf(size) === -1) return;
    this.size = size;
    this.storage.setSize(size);
    this.load("resize");
  };

  GameManager.prototype.render = function (info) {
    var state = this.state;
    var best = this.storage.getBestScore(this.size);

    if (state.score > best) {
      best = state.score;
      this.storage.setBestScore(this.size, best);
    }

    if (state.over) {
      this.storage.clearGameState(this.size);
    } else {
      this.storage.setGameState(this.size, state);
    }

    info.size = this.size;
    info.sizes = this.sizes;
    info.tiles = state.tiles;
    info.score = state.score;
    info.best = best;
    info.newBest = state.score > 0 && state.score > this.bestAtStart;
    info.over = state.over;
    info.canUndo = this.history().length > 0;
    info.inProgress = info.canUndo || state.score > 0;

    this.actuator.render(info);
  };

  root.GameManager = GameManager;
})(this);
