// Game state: the current board, score, next tile, undo history and saving.
// Rules live in game_logic.js, drawing in html_actuator.js.
(function (root) {
  "use strict";

  var Logic = root.TetraLogic;
  var START_TILES = 2;
  var MAX_COLOR = 10; // colors that have styles in main.css

  function GameManager(config, storage, actuator, input) {
    this.sizes = config.sizes;
    this.boards = config.boards;
    this.storage = storage;
    this.actuator = actuator;
    this.histories = {}; // undo stacks per board size, kept in memory
    this.confirming = false;

    input.on("move", this.move.bind(this));
    input.on("undo", this.undo.bind(this));
    input.on("restart", this.requestRestart.bind(this));
    input.on("restart-now", this.restart.bind(this));
    input.on("cancel", this.cancel.bind(this));
    input.on("size", this.setSize.bind(this));

    var saved = storage.getSize();
    this.size = this.sizes.indexOf(saved) !== -1 ? saved : config.size;
    this.load("init");
  }

  // Rules of the current board: color weights, the smallest group that
  // bursts and the chance that two tiles come at once. Bigger boards use more
  // colors or bigger groups.
  GameManager.prototype.rules = function () {
    return this.boards[this.size];
  };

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
    var state = { tiles: [], score: 0, over: false, nextId: 1, streak: 0 };
    for (var i = 0; i < START_TILES; i++) {
      var spawn = Logic.chooseSpawn(this.size, state.tiles, this.rules().weights);
      if (spawn) {
        state.tiles.push({ id: state.nextId++, x: spawn.x, y: spawn.y, color: spawn.color });
      }
    }
    state.next = this.nextSpawn();
    return state;
  };

  GameManager.prototype.nextSpawn = function () {
    var rules = this.rules();
    return Logic.nextSpawn(rules.weights, rules.double);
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

    var weights = this.rules().weights;
    var validColor = function (c) {
      return Number.isInteger(c) && c >= 1 && c <= weights.length && weights[c - 1] > 0;
    };
    var next = Number.isInteger(state.next) ? [state.next] : state.next;
    var maxId = state.tiles.reduce(function (m, t) { return Math.max(m, t.id); }, 0);
    return {
      tiles: state.tiles.map(function (t) { return { id: t.id, x: t.x, y: t.y, color: t.color }; }),
      score: Number.isFinite(state.score) && state.score > 0 ? state.score : 0,
      over: false,
      nextId: maxId + 1,
      next: Array.isArray(next) && next.length >= 1 && next.length <= 2 && next.every(validColor) ?
        next.slice() : this.nextSpawn(),
      streak: Number.isInteger(state.streak) && state.streak > 0 ? state.streak : 0
    };
  };

  GameManager.prototype.move = function (direction) {
    var state = this.state;
    if (state.over || this.confirming) return;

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

    var groups = this.takeGroups(slid, false);
    var tiles = slid.filter(function (t) { return !t.cleared; });

    // New tiles have the colors shown as "Next" (one, sometimes two).
    var spawned = [];
    state.next.forEach(function (color) {
      var cell = Logic.chooseCell(this.size, tiles, color);
      if (!cell) return;
      var tile = { id: state.nextId++, x: cell.x, y: cell.y, color: color };
      spawned.push(tile);
      tiles.push(tile);
    }, this);
    if (spawned.length) {
      // With no other room a new tile may complete a group: it bursts too.
      groups = groups.concat(this.takeGroups(tiles, true));
      tiles = tiles.filter(function (t) { return !t.cleared; });
    }
    state.next = this.nextSpawn();

    var streak = groups.length ? state.streak + 1 : 0;
    var multiplier = Logic.comboMultiplier(streak, groups.length);
    var points = 0;
    groups.forEach(function (g) {
      g.points = g.base * multiplier;
      points += g.points;
    });

    state.tiles = tiles.map(function (t) { return { id: t.id, x: t.x, y: t.y, color: t.color }; });
    state.score += points;
    state.streak = streak;
    state.over = !Logic.canMove(this.size, state.tiles);

    this.render({
      type: "move",
      direction: direction,
      slid: slid,
      groups: groups,
      spawned: spawned,
      points: points,
      multiplier: multiplier
    });
  };

  // Find groups that burst, mark their tiles as cleared and describe them.
  GameManager.prototype.takeGroups = function (tiles, late) {
    return Logic.findGroups(this.size, tiles, this.rules().group).map(function (group) {
      group.forEach(function (t) { t.cleared = true; });
      return {
        tiles: group.map(function (t) { return { id: t.id, x: t.x, y: t.y, color: t.color }; }),
        color: group[0].color,
        base: Logic.groupPoints(group.length),
        late: late
      };
    });
  };

  GameManager.prototype.snapshot = function () {
    var s = this.state;
    return {
      tiles: s.tiles.map(function (t) { return { id: t.id, x: t.x, y: t.y, color: t.color }; }),
      score: s.score,
      next: s.next.slice(),
      streak: s.streak
    };
  };

  GameManager.prototype.undo = function () {
    if (this.confirming) return;
    var previous = this.history().pop();
    if (!previous) {
      this.actuator.nudge(null);
      return;
    }
    this.state.tiles = previous.tiles;
    this.state.score = previous.score;
    this.state.next = previous.next;
    this.state.streak = previous.streak;
    this.state.over = false;
    this.render({ type: "undo" });
  };

  GameManager.prototype.inProgress = function () {
    return !this.state.over && (this.history().length > 0 || this.state.score > 0);
  };

  // "New game" in the middle of a game asks first.
  GameManager.prototype.requestRestart = function () {
    if (this.confirming) return;
    if (!this.inProgress()) {
      this.restart();
      return;
    }
    this.confirming = true;
    this.actuator.showConfirm(this.state.score);
  };

  GameManager.prototype.cancel = function () {
    if (!this.confirming) return;
    this.confirming = false;
    this.actuator.hideConfirm();
  };

  GameManager.prototype.restart = function () {
    this.confirming = false;
    this.histories[this.size] = [];
    this.storage.clearGameState(this.size);
    this.state = this.freshState();
    this.bestAtStart = this.storage.getBestScore(this.size);
    this.render({ type: "new" });
  };

  GameManager.prototype.setSize = function (size) {
    if (this.confirming || size === this.size || this.sizes.indexOf(size) === -1) return;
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
    info.group = this.rules().group;
    info.colors = this.rules().weights.filter(function (w) { return w > 0; }).length;
    info.tiles = state.tiles;
    info.next = state.next.slice();
    info.score = state.score;
    info.best = best;
    info.newBest = state.score > 0 && state.score > this.bestAtStart;
    info.over = state.over;
    info.canUndo = this.history().length > 0;

    this.actuator.render(info);
  };

  root.GameManager = GameManager;
})(this);
