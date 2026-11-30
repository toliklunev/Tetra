// Draws the game and runs its animations.
//
// Tiles keep their DOM elements between moves (keyed by tile id), so a move
// is a CSS transition of each tile's position. Everything else (spawn, glue,
// bursts, particles, score) is timed off the slide.
(function (root) {
  "use strict";

  var Logic = root.TetraLogic;

  var GAP = 0.14;      // gap between cells, as a share of the cell size
  var SLIDE = 140;     // ms, must match --slide in main.scss
  var CHARGE = 110;    // ms a group glows before it bursts
  var OVER_DELAY = 650;

  function HTMLActuator() {
    this.board = document.querySelector(".board");
    this.cellLayer = document.querySelector(".board-cells");
    this.tileLayer = document.querySelector(".board-tiles");
    this.fxLayer = document.querySelector(".board-fx");
    this.overlay = document.querySelector(".game-over");
    this.overlayScore = document.querySelector(".game-over-score");
    this.overlayBest = document.querySelector(".game-over-best");
    this.scoreBox = document.querySelector(".score-box");
    this.scoreValue = document.querySelector(".score-box .value");
    this.bestBox = document.querySelector(".best-box");
    this.bestValue = document.querySelector(".best-box .value");
    this.undoButton = document.querySelector("[data-action=undo]");
    this.sizePicker = document.querySelector(".size-picker");

    this.tiles = new Map();    // id -> element
    this.bridges = new Map();  // "a-b" -> element
    this.dying = new Set();    // elements on their way out
    this.timers = [];
    this.size = 0;
    this.shownScore = 0;
    this.lastSizes = null;

    var motion = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)");
    this.reduced = !!(motion && motion.matches);
    var self = this;
    if (motion && motion.addEventListener) {
      motion.addEventListener("change", function (e) { self.reduced = e.matches; });
    }
  }

  // ---- timing helpers -----------------------------------------------------

  HTMLActuator.prototype.later = function (ms, fn) {
    if (this.reduced || ms <= 0) {
      fn();
      return;
    }
    var entry = { fn: fn };
    entry.id = setTimeout(function () {
      entry.done = true;
      fn();
    }, ms);
    this.timers.push(entry);
  };

  // A new render starts: finish everything the previous one scheduled.
  HTMLActuator.prototype.flush = function () {
    var timers = this.timers;
    this.timers = [];
    timers.forEach(function (entry) {
      if (entry.done) return;
      clearTimeout(entry.id);
      entry.fn();
    });
    this.dying.forEach(function (el) { el.remove(); });
    this.dying.clear();
  };

  HTMLActuator.prototype.animate = function (el, keyframes, options) {
    if (this.reduced || !el.animate) return null;
    return el.animate(keyframes, options);
  };

  HTMLActuator.prototype.kill = function (el, keyframes, options) {
    var self = this;
    this.dying.add(el);
    var anim = this.animate(el.firstElementChild || el, keyframes, options);
    if (!anim) {
      this.dying.delete(el);
      el.remove();
      return;
    }
    anim.onfinish = function () {
      self.dying.delete(el);
      el.remove();
    };
  };

  // ---- geometry -----------------------------------------------------------

  // Center of a cell as a fraction of the board side.
  HTMLActuator.prototype.center = function (x, y) {
    var cell = 1 / (this.size + (this.size + 1) * GAP);
    var gap = cell * GAP;
    return {
      x: gap + x * (cell + gap) + cell / 2,
      y: gap + y * (cell + gap) + cell / 2,
      cell: cell
    };
  };

  function place(el, x, y) {
    el.style.setProperty("--x", x);
    el.style.setProperty("--y", y);
  }

  // ---- board --------------------------------------------------------------

  HTMLActuator.prototype.buildBoard = function (size) {
    this.size = size;
    this.board.style.setProperty("--n", size);
    this.board.style.setProperty("--g", GAP);
    this.board.setAttribute("aria-label", "Game board, " + size + " by " + size);

    var cells = document.createDocumentFragment();
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        var cell = document.createElement("div");
        cell.className = "cell";
        place(cell, x, y);
        cell.style.setProperty("--d", (x + y) * 18 + "ms");
        cells.appendChild(cell);
      }
    }
    this.cellLayer.replaceChildren(cells);
    this.cellLayer.classList.remove("is-fresh");
    void this.cellLayer.offsetWidth;
    this.cellLayer.classList.add("is-fresh");
  };

  HTMLActuator.prototype.buildSizePicker = function (sizes, current) {
    var key = sizes.join(",");
    if (this.lastSizes !== key) {
      this.lastSizes = key;
      var html = sizes.map(function (n) {
        return '<button type="button" data-action="size" data-size="' + n + '">' +
          n + "<span>×</span>" + n + "</button>";
      }).join("");
      this.sizePicker.innerHTML = html;
    }
    Array.prototype.forEach.call(this.sizePicker.children, function (button) {
      var active = Number(button.getAttribute("data-size")) === current;
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
  };

  // ---- tiles --------------------------------------------------------------

  HTMLActuator.prototype.makeTile = function (tile) {
    var el = document.createElement("div");
    el.className = "tile c-" + tile.color;
    place(el, tile.x, tile.y);
    var inner = document.createElement("div");
    inner.className = "tile-inner";
    el.appendChild(inner);
    this.tileLayer.appendChild(el);
    this.tiles.set(tile.id, el);
    return el;
  };

  HTMLActuator.prototype.popIn = function (el, delay) {
    this.animate(el.firstElementChild, [
      { transform: "scale(0)", opacity: 0 },
      { transform: "scale(1.12)", opacity: 1, offset: 0.6 },
      { transform: "scale(1)", opacity: 1 }
    ], { duration: 260, delay: delay || 0, easing: "cubic-bezier(.2,.9,.3,1.2)", fill: "backwards" });
  };

  HTMLActuator.prototype.squash = function (el, direction) {
    var horizontal = direction === 1 || direction === 3;
    var squeezed = horizontal ? "scale(.86, 1.08)" : "scale(1.08, .86)";
    this.animate(el.firstElementChild, [
      { transform: "scale(1)" },
      { transform: squeezed, offset: 0.4 },
      { transform: "scale(1)" }
    ], { duration: 190, delay: SLIDE * 0.75, easing: "ease-out" });
  };

  // ---- glued pairs ----------------------------------------------------------

  function pairKey(a, b) {
    return a.id < b.id ? a.id + "-" + b.id : b.id + "-" + a.id;
  }

  HTMLActuator.prototype.makeBridge = function (a, b) {
    var el = document.createElement("div");
    el.className = "bridge c-" + a.color + (a.y === b.y ? " is-h" : " is-v");
    place(el, (a.x + b.x) / 2, (a.y + b.y) / 2);
    el.appendChild(document.createElement("div")).className = "bridge-inner";
    this.tileLayer.insertBefore(el, this.tileLayer.firstChild);
    return el;
  };

  // Show bridges for `pairs`; bridges not in the list fade away.
  HTMLActuator.prototype.syncBridges = function (pairs, delay) {
    var self = this;
    var wanted = new Map();
    pairs.forEach(function (p) { wanted.set(pairKey(p[0], p[1]), p); });

    this.bridges.forEach(function (el, key) {
      var pair = wanted.get(key);
      if (pair) {
        place(el, (pair[0].x + pair[1].x) / 2, (pair[0].y + pair[1].y) / 2);
        return;
      }
      self.bridges.delete(key);
      self.kill(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 120 });
    });

    wanted.forEach(function (pair, key) {
      if (self.bridges.has(key)) return;
      var el = self.makeBridge(pair[0], pair[1]);
      self.bridges.set(key, el);
      el.classList.add("is-waiting");
      self.later(delay, function () {
        el.classList.remove("is-waiting");
        self.animate(el.firstElementChild, [
          { transform: "scale(0)" },
          { transform: "scale(1.15)", offset: 0.6 },
          { transform: "scale(1)" }
        ], { duration: 220, easing: "ease-out" });
      });
    });
  };

  // ---- effects --------------------------------------------------------------

  HTMLActuator.prototype.burst = function (group, els) {
    var self = this;
    var rect = this.board.getBoundingClientRect();
    var side = rect.width;

    els.forEach(function (el) {
      self.dying.add(el);
      // Bridges sit under the tiles and would show through them as the
      // tiles fade, so they go first.
      var anim = el.classList.contains("bridge") ?
        self.animate(el.firstElementChild, [{ opacity: 1 }, { opacity: 0 }],
          { duration: 50, fill: "forwards" }) :
        self.animate(el.firstElementChild, [
          { transform: "scale(1.12)", filter: "brightness(1.6)", opacity: 1 },
          { transform: "scale(.2)", filter: "brightness(2)", opacity: 0 }
        ], { duration: 170, easing: "cubic-bezier(.5,0,.9,.4)", fill: "forwards" });
      var done = function () {
        self.dying.delete(el);
        el.remove();
      };
      if (anim) anim.onfinish = done; else done();
    });

    if (this.reduced) return;

    var cx = 0, cy = 0, cell = 0;
    group.tiles.forEach(function (t) {
      var c = self.center(t.x, t.y);
      cx += c.x;
      cy += c.y;
      cell = c.cell;
      for (var i = 0; i < 10; i++) self.particle(c, t.color, side);
    });
    cx /= group.tiles.length;
    cy /= group.tiles.length;

    // Shock ring
    var ring = document.createElement("div");
    ring.className = "ring c-" + group.color;
    ring.style.left = cx * 100 + "%";
    ring.style.top = cy * 100 + "%";
    ring.style.width = ring.style.height = cell * 100 + "%";
    this.fxLayer.appendChild(ring);
    var spread = 1.6 + group.tiles.length * 0.35;
    ring.animate([
      { transform: "translate(-50%, -50%) scale(.4)", opacity: 0.9 },
      { transform: "translate(-50%, -50%) scale(" + spread + ")", opacity: 0 }
    ], { duration: 520, easing: "cubic-bezier(.2,.7,.3,1)" }).onfinish = function () { ring.remove(); };

    // Floating points
    var label = document.createElement("div");
    label.className = "points c-" + group.color;
    label.textContent = "+" + group.points;
    label.style.left = cx * 100 + "%";
    label.style.top = cy * 100 + "%";
    label.style.fontSize = Math.max(16, cell * side * (0.38 + group.tiles.length * 0.03)) + "px";
    this.fxLayer.appendChild(label);
    label.animate([
      { transform: "translate(-50%, -50%) scale(.4)", opacity: 0 },
      { transform: "translate(-50%, -80%) scale(1.15)", opacity: 1, offset: 0.25 },
      { transform: "translate(-50%, -170%) scale(1)", opacity: 0 }
    ], { duration: 900, easing: "cubic-bezier(.2,.7,.3,1)" }).onfinish = function () { label.remove(); };
  };

  HTMLActuator.prototype.particle = function (center, color, side) {
    var p = document.createElement("div");
    p.className = "particle c-" + color;
    var size = center.cell * (0.12 + Math.random() * 0.18);
    p.style.width = p.style.height = size * 100 + "%";
    p.style.left = center.x * 100 + "%";
    p.style.top = center.y * 100 + "%";
    this.fxLayer.appendChild(p);

    var angle = Math.random() * Math.PI * 2;
    var dist = center.cell * side * (0.7 + Math.random() * 1.1);
    var dx = Math.cos(angle) * dist;
    var dy = Math.sin(angle) * dist - center.cell * side * 0.25;
    var spin = (Math.random() - 0.5) * 540;

    p.animate([
      { transform: "translate(-50%, -50%) rotate(0deg) scale(1)", opacity: 1 },
      { transform: "translate(calc(-50% + " + dx + "px), calc(-50% + " + dy + "px)) rotate(" + spin + "deg) scale(.3)", opacity: 0 }
    ], { duration: 520 + Math.random() * 320, easing: "cubic-bezier(.15,.75,.35,1)" }).onfinish = function () { p.remove(); };
  };

  HTMLActuator.prototype.shake = function (strength) {
    var s = Math.min(10, 3 + strength);
    this.animate(this.board, [
      { transform: "translate(0, 0)" },
      { transform: "translate(" + -s + "px, " + s / 2 + "px)" },
      { transform: "translate(" + s * 0.8 + "px, " + -s / 3 + "px)" },
      { transform: "translate(" + -s / 2 + "px, " + -s / 4 + "px)" },
      { transform: "translate(" + s / 4 + "px, " + s / 4 + "px)" },
      { transform: "translate(0, 0)" }
    ], { duration: 320, easing: "ease-out" });
  };

  // Nothing moved: bump the board toward the pressed direction (or shake
  // sideways when there is nothing to undo).
  HTMLActuator.prototype.nudge = function (direction) {
    if (direction === null || direction === undefined) {
      this.animate(this.undoButton, [
        { transform: "translateX(0)" }, { transform: "translateX(-5px)" },
        { transform: "translateX(4px)" }, { transform: "translateX(0)" }
      ], { duration: 240 });
      return;
    }
    var v = Logic.VECTORS[direction];
    this.animate(this.board, [
      { transform: "translate(0, 0)" },
      { transform: "translate(" + v.x * 6 + "px, " + v.y * 6 + "px)" },
      { transform: "translate(0, 0)" }
    ], { duration: 180, easing: "ease-out" });
  };

  // ---- score ----------------------------------------------------------------

  HTMLActuator.prototype.setScore = function (score, delay, animated) {
    var self = this;
    var from = this.shownScore;
    this.shownScore = score;
    cancelAnimationFrame(this.countFrame);

    if (!animated || this.reduced || score <= from) {
      this.scoreValue.textContent = score;
      return;
    }

    this.later(delay, function () {
      var bubble = document.createElement("div");
      bubble.className = "score-bubble";
      bubble.textContent = "+" + (score - from);
      self.scoreBox.appendChild(bubble);
      bubble.addEventListener("animationend", function () { bubble.remove(); });

      self.animate(self.scoreBox, [
        { transform: "scale(1)" }, { transform: "scale(1.08)" }, { transform: "scale(1)" }
      ], { duration: 260, easing: "ease-out" });

      var started = performance.now();
      var duration = 380;
      var tick = function (now) {
        var t = Math.min(1, (now - started) / duration);
        var eased = 1 - Math.pow(1 - t, 3);
        self.scoreValue.textContent = Math.round(from + (score - from) * eased);
        if (t < 1) self.countFrame = requestAnimationFrame(tick);
      };
      self.countFrame = requestAnimationFrame(tick);
    });
  };

  // ---- main entry -------------------------------------------------------------

  HTMLActuator.prototype.render = function (info) {
    var self = this;
    this.flush();

    var type = info.type;
    var fullRedraw = type === "init" || type === "resize" || type === "new" || info.size !== this.size;

    if (info.size !== this.size) this.buildBoard(info.size);
    this.buildSizePicker(info.sizes, info.size);

    var clearDelay = 0;
    var spawnDelay = 0;

    if (fullRedraw) {
      this.redrawAll(info);
    } else if (type === "move") {
      clearDelay = this.renderMove(info);
      spawnDelay = info.groups.length ? SLIDE + CHARGE : SLIDE;
    } else if (type === "undo") {
      this.renderUndo(info);
    }

    // Score and best
    this.setScore(info.score, clearDelay, type === "move");
    if (type !== "move") this.shownScore = info.score;
    this.bestValue.textContent = info.best;
    this.bestBox.classList.toggle("is-record", info.newBest);

    // Controls
    this.undoButton.disabled = !info.canUndo;
    if (root.tetraInput) {
      root.tetraInput.needsConfirm = function () { return info.inProgress && !info.over; };
    }

    // Game over
    this.board.classList.remove("is-over");
    this.overlay.classList.remove("is-visible");
    this.overlay.setAttribute("aria-hidden", "true");
    if (info.over) {
      this.later(type === "move" ? OVER_DELAY + spawnDelay : 0, function () {
        self.overlayScore.textContent = info.score;
        self.overlayBest.hidden = !info.newBest;
        self.board.classList.add("is-over");
        self.overlay.classList.add("is-visible");
        self.overlay.setAttribute("aria-hidden", "false");
      });
    }
  };

  HTMLActuator.prototype.redrawAll = function (info) {
    var self = this;
    var old = Array.from(this.tiles.values()).concat(Array.from(this.bridges.values()));
    var hadTiles = old.length > 0;
    this.tiles.clear();
    this.bridges.clear();

    // A new board size changes the layout under the old tiles: drop them.
    if (info.type === "resize") {
      old.forEach(function (el) { el.remove(); });
      old = [];
    }

    old.forEach(function (el) {
      var x = Number(el.style.getPropertyValue("--x")) || 0;
      var y = Number(el.style.getPropertyValue("--y")) || 0;
      self.kill(el, [
        { transform: "scale(1)", opacity: 1 },
        { transform: "scale(0)", opacity: 0 }
      ], { duration: 180, delay: (x + y) * 14, easing: "ease-in", fill: "forwards" });
    });

    var base = hadTiles && info.type !== "resize" ? 200 : 60;
    info.tiles.forEach(function (tile) {
      var el = self.makeTile(tile);
      self.popIn(el, base + (tile.x + tile.y) * 35);
    });
    this.syncBridges(Logic.findPairs(info.size, info.tiles), base + 200);
  };

  HTMLActuator.prototype.renderMove = function (info) {
    var self = this;
    var clearing = new Map(); // tile id -> group
    info.groups.forEach(function (g) {
      g.tiles.forEach(function (t) { clearing.set(t.id, g); });
    });

    // Slide every tile (including the ones about to burst)
    var before = {};
    info.slid.forEach(function (t) {
      var el = self.tiles.get(t.id);
      if (!el) {
        el = self.makeTile(t);
      }
      before[t.id] = {
        x: Number(el.style.getPropertyValue("--x")),
        y: Number(el.style.getPropertyValue("--y"))
      };
      var movedTile = before[t.id].x !== t.x || before[t.id].y !== t.y;
      place(el, t.x, t.y);
      if (movedTile && !clearing.has(t.id)) self.squash(el, info.direction);
    });

    // Glue: bridges between all pairs after the slide. Bridges inside a
    // bursting group leave the board together with the group.
    var pairs = Logic.findPairs(info.size, info.slid);
    this.syncBridges(pairs, SLIDE);
    var groupBridges = new Map(); // group -> [bridge elements]
    pairs.forEach(function (p) {
      var g = clearing.get(p[0].id);
      if (!g) return;
      var key = pairKey(p[0], p[1]);
      if (!groupBridges.has(g)) groupBridges.set(g, []);
      groupBridges.get(g).push(self.bridges.get(key));
      self.bridges.delete(key);
    });

    if (!info.groups.length) {
      this.addSpawn(info.spawned, SLIDE);
      return 0;
    }

    // Groups: glow when they land, then burst
    var cleared = 0;
    info.groups.forEach(function (g) {
      cleared += g.tiles.length;
      var els = g.tiles.map(function (t) {
        var el = self.tiles.get(t.id);
        self.tiles.delete(t.id);
        return el;
      });
      self.later(SLIDE - 20, function () {
        els.forEach(function (el) {
          self.animate(el.firstElementChild, [
            { transform: "scale(1)", filter: "brightness(1)" },
            { transform: "scale(1.12)", filter: "brightness(1.6)" }
          ], { duration: CHARGE, easing: "ease-out", fill: "forwards" });
        });
      });
      self.later(SLIDE + CHARGE, function () {
        self.burst(g, els.concat(groupBridges.get(g) || []));
      });
    });

    this.later(SLIDE + CHARGE, function () {
      if (info.groups.length > 1 || cleared >= 5) self.shake(cleared + info.groups.length * 2);
    });

    // A new tile that lands where a group just burst waits for the burst.
    var spawnDelay = SLIDE + CHARGE + 40;
    if (info.spawned && info.slid.some(function (t) {
      return clearing.has(t.id) && t.x === info.spawned.x && t.y === info.spawned.y;
    })) {
      spawnDelay += 150;
    }
    this.addSpawn(info.spawned, spawnDelay);
    return SLIDE + CHARGE;
  };

  HTMLActuator.prototype.addSpawn = function (tile, delay) {
    if (!tile) return;
    var self = this;
    var el = this.makeTile(tile);
    el.classList.add("is-waiting");
    this.later(delay, function () {
      el.classList.remove("is-waiting");
      self.popIn(el, 0);
    });
  };

  HTMLActuator.prototype.renderUndo = function (info) {
    var self = this;
    var keep = new Set();

    info.tiles.forEach(function (tile) {
      keep.add(tile.id);
      var el = self.tiles.get(tile.id);
      if (el) {
        place(el, tile.x, tile.y);
      } else {
        el = self.makeTile(tile);
        self.popIn(el, SLIDE * 0.6);
      }
    });

    this.tiles.forEach(function (el, id) {
      if (keep.has(id)) return;
      self.tiles.delete(id);
      self.kill(el, [
        { transform: "scale(1)", opacity: 1 },
        { transform: "scale(0)", opacity: 0 }
      ], { duration: 160, easing: "ease-in", fill: "forwards" });
    });

    this.syncBridges(Logic.findPairs(info.size, info.tiles), SLIDE);
  };

  root.HTMLActuator = HTMLActuator;
})(this);
