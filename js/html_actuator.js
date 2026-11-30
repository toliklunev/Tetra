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

  var silent = { play: function () {}, vibrate: function () {} };

  function HTMLActuator(sound) {
    this.sound = sound || silent;
    this.board = document.querySelector(".board");
    this.cellLayer = document.querySelector(".board-cells");
    this.tileLayer = document.querySelector(".board-tiles");
    this.fxLayer = document.querySelector(".board-fx");
    this.overlay = document.querySelector(".game-over");
    this.overlayScore = document.querySelector(".game-over-score");
    this.overlayBest = document.querySelector(".game-over-best");
    this.confirm = document.querySelector(".confirm");
    this.confirmScore = document.querySelector(".confirm-score");
    this.scoreBox = document.querySelector(".score-box");
    this.scoreValue = document.querySelector(".score-box .value");
    this.bestBox = document.querySelector(".best-box");
    this.bestValue = document.querySelector(".best-box .value");
    this.nextBox = document.querySelector(".next-tiles");
    this.undoButton = document.querySelector(".controls [data-action=undo]");
    this.sizePicker = document.querySelector(".size-picker");
    this.rule = document.querySelector(".rule");

    this.tiles = new Map();    // id -> element
    this.bridges = new Map();  // "a-b" -> element
    this.dying = new Set();    // elements on their way out
    this.timers = [];
    this.size = 0;
    this.shownScore = 0;
    this.shownNext = "";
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
    if (this.reduced || !el || !el.animate) return null;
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
      this.sizePicker.innerHTML = sizes.map(function (n) {
        return '<button type="button" data-action="size" data-size="' + n + '">' +
          n + "<span>×</span>" + n + "</button>";
      }).join("");
    }
    Array.prototype.forEach.call(this.sizePicker.children, function (button) {
      var active = Number(button.getAttribute("data-size")) === current;
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
  };

  // "Next": the color of the tile (or two tiles) that come after the move.
  HTMLActuator.prototype.setNext = function (colors, delay) {
    var self = this;
    var key = colors.join(",");
    if (key === this.shownNext) return;
    this.shownNext = key;
    this.later(delay, function () {
      self.nextBox.classList.toggle("is-double", colors.length > 1);
      self.nextBox.setAttribute("aria-label", "Next: " + (colors.length > 1 ? "two tiles" : "one tile"));
      self.nextBox.replaceChildren.apply(self.nextBox, colors.map(function (color, i) {
        var tile = document.createElement("span");
        tile.className = "tile-inner c-" + color;
        self.animate(tile, [
          { transform: "scale(.7)", opacity: 0 },
          { transform: "scale(1)", opacity: 1 }
        ], { duration: 180, delay: i * 60, easing: "ease-out", fill: "backwards" });
        return tile;
      }));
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
      { transform: "scale(.6)", opacity: 0 },
      { transform: "scale(1)", opacity: 1 }
    ], { duration: 180, delay: delay || 0, easing: "cubic-bezier(.2,.7,.3,1)", fill: "backwards" });
  };

  // ---- glued pairs ----------------------------------------------------------
  // A pair is drawn as one piece: a filler of the same color fills the gap
  // between the two tiles (and their rounded corners on that side).

  var GLUE = ["is-glued-top", "is-glued-bottom", "is-glued-left", "is-glued-right"];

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

  // Glued tiles hand their glow to the backing under the pair, and a
  // vertical pair shares one light gradient (see .is-glued-* in main.scss),
  // so the pair reads as a single piece.
  HTMLActuator.prototype.applyGlue = function (pairs, delay) {
    var self = this;
    var side = new Map();
    var partners = new Map();
    pairs.forEach(function (p) {
      partners.set(p[0].id, (partners.get(p[0].id) || 0) + 1);
      partners.set(p[1].id, (partners.get(p[1].id) || 0) + 1);
      var vertical = p[0].x === p[1].x;
      var first = vertical ? (p[0].y < p[1].y ? p[0] : p[1]) : (p[0].x < p[1].x ? p[0] : p[1]);
      var second = first === p[0] ? p[1] : p[0];
      side.set(first.id, vertical ? "is-glued-bottom" : "is-glued-right");
      side.set(second.id, vertical ? "is-glued-top" : "is-glued-left");
    });

    this.tiles.forEach(function (el, id) {
      var want = partners.get(id) === 1 ? side.get(id) : undefined;
      var has = GLUE.filter(function (c) { return el.classList.contains(c); })[0];
      if (want === has) return;
      if (has) el.classList.remove(has);
      if (want) self.later(delay, function () { el.classList.add(want); });
    });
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
      self.kill(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 100 });
    });

    this.applyGlue(pairs, delay);
    this.addBridges(pairs, delay);
  };

  // Add bridges for pairs that don't have one yet; they grow in after `delay`.
  HTMLActuator.prototype.addBridges = function (pairs, delay) {
    var self = this;
    pairs.forEach(function (pair) {
      var key = pairKey(pair[0], pair[1]);
      if (self.bridges.has(key)) return;
      var el = self.makeBridge(pair[0], pair[1]);
      self.bridges.set(key, el);
      el.classList.add("is-waiting");
      self.later(delay, function () {
        el.classList.remove("is-waiting");
        var axis = el.classList.contains("is-h") ? "scaleX" : "scaleY";
        self.animate(el.firstElementChild, [
          { transform: axis + "(0)" },
          { transform: axis + "(1)" }
        ], { duration: 200, easing: "ease-out" });
      });
    });
  };

  // ---- effects --------------------------------------------------------------

  HTMLActuator.prototype.burst = function (group, els) {
    var self = this;
    var side = this.board.getBoundingClientRect().width;

    els.forEach(function (el) {
      self.dying.add(el);
      // Bridges sit under the tiles and would show through them as the
      // tiles fade, so they go first.
      var anim = el.classList.contains("bridge") ?
        self.animate(el.firstElementChild, [{ opacity: 1 }, { opacity: 0 }],
          { duration: 50, fill: "forwards" }) :
        self.animate(el.firstElementChild, [
          { transform: "scale(1)", filter: "brightness(1.25)", opacity: 1 },
          { transform: "scale(.7)", filter: "brightness(1.4)", opacity: 0 }
        ], { duration: 200, easing: "ease-in", fill: "forwards" });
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
      for (var i = 0; i < 4; i++) self.particle(c, t.color, side);
    });
    cx /= group.tiles.length;
    cy /= group.tiles.length;

    this.floatText("+" + group.points, "points", cx, cy, Math.max(15, cell * side * 0.3), 0);
  };

  HTMLActuator.prototype.floatText = function (text, className, x, y, fontSize, delay) {
    var label = document.createElement("div");
    label.className = className;
    label.textContent = text;
    label.style.left = x * 100 + "%";
    label.style.top = y * 100 + "%";
    label.style.fontSize = fontSize + "px";
    this.fxLayer.appendChild(label);
    label.animate([
      { transform: "translate(-50%, -50%)", opacity: 0 },
      { transform: "translate(-50%, -70%)", opacity: 1, offset: 0.2 },
      { transform: "translate(-50%, -90%)", opacity: 1, offset: 0.65 },
      { transform: "translate(-50%, -130%)", opacity: 0 }
    ], { duration: 900, delay: delay, easing: "ease-out", fill: "backwards" })
      .onfinish = function () { label.remove(); };
  };

  HTMLActuator.prototype.particle = function (center, color, side) {
    var p = document.createElement("div");
    p.className = "particle c-" + color;
    var size = center.cell * (0.06 + Math.random() * 0.08);
    p.style.width = p.style.height = size * 100 + "%";
    p.style.left = center.x * 100 + "%";
    p.style.top = center.y * 100 + "%";
    this.fxLayer.appendChild(p);

    var angle = Math.random() * Math.PI * 2;
    var dist = center.cell * side * (0.35 + Math.random() * 0.45);
    var dx = Math.cos(angle) * dist;
    var dy = Math.sin(angle) * dist;
    var spin = (Math.random() - 0.5) * 180;

    p.animate([
      { transform: "translate(-50%, -50%) rotate(0deg) scale(1)", opacity: 1 },
      { transform: "translate(calc(-50% + " + dx + "px), calc(-50% + " + dy + "px)) rotate(" + spin + "deg) scale(.6)", opacity: 0 }
    ], { duration: 420 + Math.random() * 200, easing: "cubic-bezier(.2,.7,.3,1)" }).onfinish = function () { p.remove(); };
  };

  // Nothing moved: bump the board toward the pressed direction (or shake
  // the Undo button when there is nothing to undo).
  HTMLActuator.prototype.nudge = function (direction) {
    this.sound.play("bump");
    if (direction === null || direction === undefined) {
      this.animate(this.undoButton, [
        { transform: "translateX(0)" }, { transform: "translateX(-3px)" },
        { transform: "translateX(3px)" }, { transform: "translateX(0)" }
      ], { duration: 240 });
      return;
    }
    var v = Logic.VECTORS[direction];
    this.animate(this.board, [
      { transform: "translate(0, 0)" },
      { transform: "translate(" + v.x * 4 + "px, " + v.y * 4 + "px)" },
      { transform: "translate(0, 0)" }
    ], { duration: 180, easing: "ease-out" });
  };

  // ---- dialogs --------------------------------------------------------------

  HTMLActuator.prototype.showDialog = function (el, focus) {
    el.classList.add("is-visible");
    el.setAttribute("aria-hidden", "false");
    if (focus) {
      var button = el.querySelector(".button-primary");
      if (button) button.focus({ preventScroll: true });
    }
  };

  HTMLActuator.prototype.hideDialog = function (el) {
    if (el.contains(document.activeElement)) document.activeElement.blur();
    el.classList.remove("is-visible");
    el.setAttribute("aria-hidden", "true");
  };

  HTMLActuator.prototype.showConfirm = function (score) {
    this.confirmScore.textContent = score;
    this.board.classList.add("is-dimmed");
    this.showDialog(this.confirm, true);
  };

  HTMLActuator.prototype.hideConfirm = function () {
    this.board.classList.remove("is-dimmed");
    this.hideDialog(this.confirm);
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
    this.rule.innerHTML = "Groups of <strong>" + info.group + "</strong> burst · <strong>" +
      info.colors + "</strong> colors";

    var timing = { clear: 0, spawn: 0 };

    if (fullRedraw) {
      this.redrawAll(info);
      if (type === "new") this.sound.play("new");
    } else if (type === "move") {
      timing = this.renderMove(info);
    } else if (type === "undo") {
      this.renderUndo(info);
      this.sound.play("undo");
    }

    this.setScore(info.score, timing.clear, type === "move");
    this.setNext(info.next, type === "move" ? timing.spawn : 0);
    this.bestValue.textContent = info.best;
    this.bestBox.classList.toggle("is-record", info.newBest);
    this.undoButton.disabled = !info.canUndo;

    // Dialogs
    this.hideConfirm();
    this.board.classList.remove("is-over");
    this.hideDialog(this.overlay);
    if (info.over) {
      this.later(type === "move" ? OVER_DELAY + timing.spawn : 0, function () {
        self.overlayScore.textContent = info.score;
        self.overlayBest.hidden = !info.newBest;
        self.board.classList.add("is-over");
        self.showDialog(self.overlay, type === "move");
        if (type === "move") {
          self.sound.play(info.newBest ? "record" : "over");
          self.sound.vibrate([30, 60, 40]);
        }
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
    this.syncBridges(Logic.findPairs(info.size, info.tiles), base + 220);
  };

  // Charge a group, then burst it `at` ms from now.
  HTMLActuator.prototype.scheduleBurst = function (group, els, at) {
    var self = this;
    this.later(at - CHARGE, function () {
      els.forEach(function (el) {
        if (el.classList.contains("bridge")) return;
        self.animate(el.firstElementChild, [
          { filter: "brightness(1)" },
          { filter: "brightness(1.25)" }
        ], { duration: CHARGE, easing: "ease-out", fill: "forwards" });
      });
    });
    this.later(at, function () { self.burst(group, els); });
  };

  // Elements of a group (tiles and the bridges between them), taken out of
  // the live maps so later renders don't touch them.
  HTMLActuator.prototype.takeGroupElements = function (group) {
    var self = this;
    var ids = new Set(group.tiles.map(function (t) { return t.id; }));
    var els = [];
    group.tiles.forEach(function (t) {
      var el = self.tiles.get(t.id);
      if (el) els.push(el);
      self.tiles.delete(t.id);
    });
    this.bridges.forEach(function (el, key) {
      var parts = key.split("-").map(Number);
      if (ids.has(parts[0]) && ids.has(parts[1])) {
        els.push(el);
        self.bridges.delete(key);
      }
    });
    return els;
  };

  HTMLActuator.prototype.renderMove = function (info) {
    var self = this;
    var groups = info.groups.filter(function (g) { return !g.late; });
    var late = info.groups.filter(function (g) { return g.late; });
    var clearing = new Set();
    groups.forEach(function (g) {
      g.tiles.forEach(function (t) { clearing.add(t.id); });
    });

    this.sound.play("move");

    // Slide every tile (including the ones about to burst)
    info.slid.forEach(function (t) {
      var el = self.tiles.get(t.id) || self.makeTile(t);
      place(el, t.x, t.y);
    });

    // Glue: one piece per pair after the slide, including pairs inside
    // groups that are about to burst (they burst as one piece).
    this.syncBridges(Logic.findPairs(info.size, info.slid), SLIDE);

    var burstAt = SLIDE + CHARGE;
    var cleared = 0;
    groups.forEach(function (g) {
      cleared += g.tiles.length;
      self.scheduleBurst(g, self.takeGroupElements(g), burstAt);
    });

    // New tiles (one, sometimes two). One that lands where a group just
    // burst waits for the burst.
    var spawned = info.spawned;
    var spawnAt = groups.length ? burstAt + 40 : SLIDE;
    if (spawned.some(function (s) {
      return info.slid.some(function (t) { return clearing.has(t.id) && t.x === s.x && t.y === s.y; });
    })) {
      spawnAt += 150;
    }
    spawned.forEach(function (tile, i) { self.addSpawn(tile, spawnAt + i * 70); });
    var spawnEnd = spawnAt + (spawned.length - 1) * 70;

    // With no better cell, a new tile may land next to its own color: it
    // glues to it, or completes a group that bursts right after it appears.
    var lateAt = spawnEnd + 220 + CHARGE;
    if (spawned.length) {
      var fresh = new Set(spawned.map(function (t) { return t.id; }));
      var around = info.slid.filter(function (t) { return !clearing.has(t.id); }).concat(spawned);
      this.addBridges(Logic.findPairs(info.size, around).filter(function (p) {
        return fresh.has(p[0].id) || fresh.has(p[1].id);
      }), spawnEnd + 120);
      this.applyGlue(Logic.findPairs(info.size, info.tiles), spawnEnd + 120);
    }
    if (late.length) {
      late.forEach(function (g) {
        cleared += g.tiles.length;
        self.scheduleBurst(g, self.takeGroupElements(g), lateAt);
      });
    }

    var firstBurst = groups.length ? burstAt : late.length ? lateAt : 0;
    if (firstBurst) {
      this.later(firstBurst, function () {
        self.sound.play("burst", { size: cleared, combo: info.multiplier });
        self.sound.vibrate(Math.min(60, 15 + (info.multiplier - 1) * 12));
        if (info.multiplier > 1) self.combo(info.multiplier);
      });
    }

    return { clear: firstBurst, spawn: late.length ? lateAt : spawnEnd };
  };

  HTMLActuator.prototype.combo = function (multiplier) {
    if (this.reduced) return;
    var side = this.board.getBoundingClientRect().width;
    this.floatText("Combo ×" + multiplier, "combo", 0.5, 0.45, Math.max(20, side * 0.075), 120);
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
