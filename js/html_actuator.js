// Draws the game and runs its animations.
//
// Tiles keep their DOM elements between moves (keyed by tile id), so a move
// is a CSS transition of each tile's position. Everything else (spawn, glue,
// bursts, particles, score) is timed off the slide.
(function (root) {
  "use strict";

  var Logic = root.TetraLogic;

  var GAP = 0.14;      // gap between cells, as a share of the cell size
  var CHARGE = 110;    // ms a group glows before it bursts
  var OVER_DELAY = 650;

  // Motion styles (the "Motion" setting).
  //   slide, ease - how tiles slide;
  //   land        - squash and wobble when a tile stops (share of its size);
  //   rebound     - how far a tile springs back off what stopped it;
  //   spawn       - how new tiles appear;
  //   pull, glue  - how hard two tiles pull together when they stick, and how long (ms);
  //   settle      - how long the squash/wobble and spring-back after a stop take (ms);
  //   shake       - board shake on big bursts and combos, px;
  //   swell       - how much a group swells before it bursts.
  var MOTIONS = {
    smooth: { slide: 140, ease: "cubic-bezier(.25,.8,.35,1)", land: 0, rebound: 0, spawn: "fade",
              pull: 0.03, glue: 170, shake: 0, swell: 1, settle: 0 },
    jelly: { slide: 150, ease: "cubic-bezier(.3,.75,.4,1)", land: 0.075, rebound: 0, spawn: "soft",
             pull: 0.07, glue: 250, shake: 3, swell: 1.07, settle: 230 },
    bounce: { slide: 130, ease: "cubic-bezier(.5,.1,.75,.95)", land: 0.035, rebound: 0.09, spawn: "spring",
              pull: 0.06, glue: 220, shake: 6, swell: 1.1, settle: 210 }
  };

  var SPAWNS = {
    fade: { duration: 180, frames: [
      { transform: "scale(.6)", opacity: 0 },
      { transform: "scale(1)", opacity: 1 }] },
    soft: { duration: 250, frames: [
      { transform: "scale(.5)", opacity: 0, easing: "ease-out" },
      { transform: "scale(1.06)", opacity: 1, offset: 0.5, easing: "ease-in-out" },
      { transform: "scale(.98)", offset: 0.78, easing: "ease-in-out" },
      { transform: "scale(1)" }] },
    spring: { duration: 290, frames: [
      { transform: "scale(.2)", opacity: 0, easing: "ease-out" },
      { transform: "scale(1.12)", opacity: 1, offset: 0.45, easing: "ease-in-out" },
      { transform: "scale(.94)", offset: 0.68, easing: "ease-in-out" },
      { transform: "scale(1.02)", offset: 0.86, easing: "ease-in-out" },
      { transform: "scale(1)" }] }
  };

  var silent = { play: function () {}, vibrate: function () {} };

  function HTMLActuator(sound) {
    this.sound = sound || silent;
    this.board = document.querySelector(".board");
    this.cellLayer = document.querySelector(".board-cells");
    this.tileLayer = document.querySelector(".board-tiles");
    this.mirrorGlow(document.querySelector(".board-glow"));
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
    this.timerBar = document.querySelector(".next-timer");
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
    this.setMotion("jelly");

    // The system "reduce motion" setting picks the Smooth style by default
    // (see application.js); the animations themselves follow the chosen style.
  }

  // Keeps a twin of every tile and joint in the glow layer: same classes
  // and same position (so it slides along), but only its glow is drawn.
  HTMLActuator.prototype.mirrorGlow = function (glowLayer) {
    var tileLayer = this.tileLayer;
    if (!glowLayer || typeof MutationObserver !== "function") return;
    var twins = new WeakMap();
    var copy = function (el) {
      var twin = twins.get(el);
      if (!twin) return;
      twin.className = el.className;
      twin.setAttribute("style", el.getAttribute("style") || "");
    };
    new MutationObserver(function (records) {
      records.forEach(function (r) {
        if (r.type === "childList" && r.target === tileLayer) {
          Array.prototype.forEach.call(r.removedNodes, function (node) {
            var twin = twins.get(node);
            if (twin) twin.remove();
            twins.delete(node);
          });
          Array.prototype.forEach.call(r.addedNodes, function (node) {
            if (node.nodeType !== 1 || twins.has(node)) return;
            var twin = document.createElement("div");
            twins.set(node, twin);
            glowLayer.appendChild(twin);
            copy(node);
          });
        } else if (r.type === "attributes" && r.target.parentNode === tileLayer) {
          copy(r.target);
        }
      });
    }).observe(tileLayer, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style"] });
  };

  HTMLActuator.prototype.setMotion = function (name) {
    this.motionName = MOTIONS[name] ? name : "jelly";
    this.m = MOTIONS[this.motionName];
    this.board.style.setProperty("--slide", this.m.slide + "ms");
    this.board.style.setProperty("--slide-ease", this.m.ease);
  };

  // ---- timing helpers -----------------------------------------------------

  HTMLActuator.prototype.later = function (ms, fn) {
    if (ms <= 0) {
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
    if (!el || !el.animate) return null;
    return el.animate(keyframes, options);
  };

  HTMLActuator.prototype.kill = function (el, keyframes, options) {
    var self = this;
    this.dying.add(el);
    el.classList.add("is-dying");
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
      var domino = colors.length > 1 && colors[0] === colors[1];
      self.nextBox.classList.toggle("is-double", colors.length > 1 && !domino);
      self.nextBox.classList.toggle("is-domino", domino);
      self.nextBox.setAttribute("aria-label", "Next: " + (domino ? "two glued tiles" :
        colors.length > 1 ? "two tiles" : typeof colors[0] === "string" ? colors[0] : "one tile"));
      var shown = domino ? [colors[0]] : colors;
      self.nextBox.replaceChildren.apply(self.nextBox, shown.map(function (color, i) {
        var tile = document.createElement("span");
        tile.className = "tile-inner " + (typeof color === "string" ? "is-" + color : "c-" + color);
        self.popIn(tile, i * 60);
        return tile;
      }));
    });
  };

  // ---- tiles --------------------------------------------------------------

  function tileClass(tile) {
    return tile.kind ? "is-" + tile.kind : "c-" + tile.color;
  }

  HTMLActuator.prototype.makeTile = function (tile) {
    var el = document.createElement("div");
    el.className = "tile " + tileClass(tile);
    place(el, tile.x, tile.y);
    var inner = document.createElement("div");
    inner.className = "tile-inner";
    if (tile.kind === "bomb") inner.appendChild(document.createElement("span")).className = "timer";
    el.appendChild(inner);
    if (tile.kind === "bomb") setTimer(el, tile.timer);
    this.tileLayer.appendChild(el);
    this.tiles.set(tile.id, el);
    return el;
  };

  function setTimer(el, timer) {
    var label = el.querySelector(".timer");
    if (label) label.textContent = timer;
    el.classList.toggle("is-urgent", timer <= 2);
  }

  // Bombs show how many moves they have left.
  HTMLActuator.prototype.updateTimers = function (tiles, delay) {
    var self = this;
    tiles.forEach(function (t) {
      if (t.kind !== "bomb") return;
      var el = self.tiles.get(t.id);
      if (!el) return;
      var label = el.querySelector(".timer");
      if (label && label.textContent === String(t.timer)) return;
      self.later(delay, function () {
        setTimer(el, t.timer);
        self.animate(label, [{ transform: "scale(1.5)", opacity: 0.4 }, { transform: "scale(1)", opacity: 1 }],
          { duration: 220, easing: "ease-out" });
      });
    });
  };

  HTMLActuator.prototype.popIn = function (el, delay) {
    var spawn = SPAWNS[this.m.spawn];
    this.animate(el.firstElementChild || el, spawn.frames,
      { duration: spawn.duration, delay: delay || 0, easing: "linear", fill: "backwards" });
  };

  // ---- glued pairs ----------------------------------------------------------
  // A pair is drawn as one piece: a filler of the same color fills the gap
  // between the two tiles (and their rounded corners on that side).

  // is-glued-many: a tile glued to more than one neighbor (a piece of three
  // or more on boards where only bigger groups burst).
  var GLUE = ["is-glued-top", "is-glued-bottom", "is-glued-left", "is-glued-right", "is-glued-many"];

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

    // Size of the glued piece each tile belongs to
    var root = new Map();
    var find = function (id) {
      while (root.get(id) !== id) id = root.get(id);
      return id;
    };
    pairs.forEach(function (p) {
      [p[0].id, p[1].id].forEach(function (id) { if (!root.has(id)) root.set(id, id); });
      root.set(find(p[0].id), find(p[1].id));
    });
    var pieceSize = new Map();
    root.forEach(function (v, id) { var r = find(id); pieceSize.set(r, (pieceSize.get(r) || 0) + 1); });
    var sizeOf = function (id) { return root.has(id) ? pieceSize.get(find(id)) : 0; };

    // Rows each piece spans, so its light gradient runs over the whole
    // piece: every tile and joint shows its own slice of it.
    var rowOf = new Map();
    var top = new Map();
    var bottom = new Map();
    pairs.forEach(function (p) {
      p.forEach(function (t) {
        rowOf.set(t.id, t.y);
        var r = find(t.id);
        top.set(r, Math.min(top.has(r) ? top.get(r) : t.y, t.y));
        bottom.set(r, Math.max(bottom.has(r) ? bottom.get(r) : t.y, t.y));
      });
    });
    var span = function (id) {
      var r = find(id);
      return { rows: bottom.get(r) - top.get(r) + 1, row: rowOf.get(id) - top.get(r) };
    };

    pairs.forEach(function (p) {
      var vertical = p[0].x === p[1].x;
      var first = vertical ? (p[0].y < p[1].y ? p[0] : p[1]) : (p[0].x < p[1].x ? p[0] : p[1]);
      var second = first === p[0] ? p[1] : p[0];
      side.set(first.id, vertical ? "is-glued-bottom" : "is-glued-right");
      side.set(second.id, vertical ? "is-glued-top" : "is-glued-left");
    });

    // Pieces of three or more are drawn flat (one color, no light gradient),
    // so their tiles and joints show no seams.
    this.bridges.forEach(function (el, key) {
      var ids = key.split("-").map(Number);
      if (!root.has(ids[0])) return;
      var a = span(ids[0]), b = span(ids[1]);
      el.style.setProperty("--pr", a.rows);
      el.style.setProperty("--row", Math.min(a.row, b.row));
    });

    this.tiles.forEach(function (el, id) {
      var size = sizeOf(id);
      var want = size === 2 ? side.get(id) : size > 2 ? "is-glued-many" : undefined;
      var has = GLUE.filter(function (c) { return el.classList.contains(c); })[0];
      var where = size ? span(id) : null;
      var same = want === has && (!where || (el.style.getPropertyValue("--pr") === String(where.rows) &&
        el.style.getPropertyValue("--row") === String(where.row)));
      if (same) return;
      if (has && has !== want) el.classList.remove(has);
      if (!want) {
        el.style.removeProperty("--pr");
        el.style.removeProperty("--row");
        return;
      }
      self.later(delay, function () {
        el.style.setProperty("--pr", where.rows);
        el.style.setProperty("--row", where.row);
        el.classList.add(want);
      });
    });
  };

  // Glue classes for one pair, right away (they set where the pair's center
  // is, which the sticking and landing animations scale around).
  HTMLActuator.prototype.glueTiles = function (pair) {
    var vertical = pair[0].x === pair[1].x;
    var first = vertical ? (pair[0].y < pair[1].y ? pair[0] : pair[1]) : (pair[0].x < pair[1].x ? pair[0] : pair[1]);
    var second = first === pair[0] ? pair[1] : pair[0];
    var a = this.tiles.get(first.id), b = this.tiles.get(second.id);
    [[a, vertical ? "is-glued-bottom" : "is-glued-right"], [b, vertical ? "is-glued-top" : "is-glued-left"]].forEach(function (item) {
      if (!item[0]) return;
      GLUE.forEach(function (c) { if (c !== item[1]) item[0].classList.remove(c); });
      item[0].classList.add(item[1]);
    });
    return [a, b];
  };

  // Two tiles stick: they pull toward each other while the joint between them
  // fills in like a thickening neck, then settle (with a wobble in the
  // springier motion styles).
  HTMLActuator.prototype.partnerCount = function (id) {
    var count = 0;
    this.bridges.forEach(function (el, key) {
      var parts = key.split("-");
      if (Number(parts[0]) === id || Number(parts[1]) === id) count++;
    });
    return count;
  };

  HTMLActuator.prototype.stick = function (bridge, pair) {
    var m = this.m;
    // In a piece of three or more the tiles can't all pull toward one
    // joint: only the joint fills in.
    var chain = this.partnerCount(pair[0].id) > 1 || this.partnerCount(pair[1].id) > 1;
    var tiles = chain ? [] : this.glueTiles(pair).filter(Boolean).map(function (el) { return el.firstElementChild; });
    var h = bridge.classList.contains("is-h");
    var p = m.pull;
    var along = function (k, cross) { return h ? k + " " + cross : cross + " " + k; };
    var wobble = m.land > 0;
    var frames = function (neck) {
      var f = [
        { scale: along(1, neck ? 0.15 : 1), easing: "ease-out" },
        { scale: along(1 - p, neck ? 0.8 : 1), offset: 0.4, easing: "ease-in-out" }
      ];
      if (wobble) {
        f.push({ scale: along(1 + p * 0.4, 1), offset: 0.68, easing: "ease-in-out" });
        f.push({ scale: along(1 - p * 0.12, 1), offset: 0.86, easing: "ease-in-out" });
      }
      f.push({ scale: along(1, 1) });
      return f;
    };
    var options = { duration: m.glue, easing: "linear" };
    var now = Date.now();
    if (!(now - this.lastStickSound < 90)) {
      this.lastStickSound = now;
      this.sound.play("stick");
    }
    this.animate(bridge.firstElementChild, frames(true), options);
    var self = this;
    tiles.forEach(function (el) {
      self.animate(el, frames(false), options);
      if (wobble) {
        self.animate(el, [{ filter: "brightness(1)" }, { filter: "brightness(1.15)", offset: 0.4 }, { filter: "brightness(1)" }],
          { duration: m.glue, easing: "ease-out" });
      }
    });
  };

  // A piece (a tile, or a glued pair with its backing) comes to a stop after
  // sliding `distance` cells: it squashes against what stopped it and wobbles
  // back (Jelly), or springs back a little first (Bounce).
  HTMLActuator.prototype.land = function (parts, direction, distance, rigid) {
    var m = this.m;
    if (!m.land && !m.rebound) return;
    var v = Logic.VECTORS[direction];
    var horizontal = v.x !== 0;
    var force = Math.min(1, 0.45 + distance * 0.2);
    var self = this;

    if (m.land && !rigid) {
      var a = m.land * force;
      var squash = function (k, cross) { return horizontal ? k + " " + cross : cross + " " + k; };
      var frames = [
        { scale: "1 1", easing: "ease-out" },
        { scale: squash(1 - a, 1 + a * 0.8), offset: 0.28, easing: "ease-in-out" },
        { scale: squash(1 + a * 0.45, 1 - a * 0.35), offset: 0.55, easing: "ease-in-out" },
        { scale: squash(1 - a * 0.15, 1 + a * 0.1), offset: 0.8, easing: "ease-in-out" },
        { scale: "1 1" }
      ];
      parts.forEach(function (el) {
        self.animate(el, frames, { duration: m.settle, delay: m.slide * 0.7, easing: "linear" });
      });
    }

    if (m.rebound || rigid) {
      var b = (m.rebound || m.land * 0.8) * force * this.cellPx();
      var at = function (k) { return (-v.x * b * k).toFixed(1) + "px " + (-v.y * b * k).toFixed(1) + "px"; };
      var bounce = [
        { translate: "0px 0px", easing: "ease-out" },
        { translate: at(1), offset: 0.3, easing: "ease-in-out" },
        { translate: at(-0.3), offset: 0.6, easing: "ease-in-out" },
        { translate: at(0.08), offset: 0.82, easing: "ease-in-out" },
        { translate: "0px 0px" }
      ];
      parts.forEach(function (el) {
        self.animate(el, bounce, { duration: m.settle, delay: m.slide * 0.8, easing: "linear" });
      });
    }
  };

  HTMLActuator.prototype.cellPx = function () {
    return this.board.clientWidth / (this.size + (this.size + 1) * GAP);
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

    this.addBridges(pairs, delay);
    this.applyGlue(pairs, delay);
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
        self.stick(el, pair);
      });
    });
  };

  // ---- effects --------------------------------------------------------------

  HTMLActuator.prototype.burst = function (group, piece) {
    var self = this;
    var side = this.board.getBoundingClientRect().width;
    var swell = this.m.swell;

    var anim = this.animate(piece, [
      { transform: "scale(" + swell + ")", filter: "brightness(1.25)", opacity: 1 },
      { transform: "scale(" + swell * 0.6 + ")", filter: "brightness(1.5)", opacity: 0 }
    ], { duration: 220, easing: "ease-in", fill: "forwards" });
    var done = function () {
      self.dying.delete(piece);
      piece.remove();
    };
    if (anim) anim.onfinish = done; else done();


    var cx = 0, cy = 0, cell = 0;
    group.tiles.forEach(function (t) {
      var c = self.center(t.x, t.y);
      cx += c.x;
      cy += c.y;
      cell = c.cell;
      for (var i = 0; i < (group.bomb ? 6 : 4); i++) {
        var color = t.kind === "rainbow" ? 1 + Math.floor(Math.random() * 6) : t.kind === "bomb" ? "spark" : t.color;
        self.particle(c, color, side, group.bomb ? 1.6 : 1);
      }
    });
    cx /= group.tiles.length;
    cy /= group.tiles.length;

    if (group.bomb) {
      var b = this.center(group.bomb.x, group.bomb.y);
      var flash = document.createElement("div");
      flash.className = "blast";
      flash.style.left = b.x * 100 + "%";
      flash.style.top = b.y * 100 + "%";
      flash.style.width = flash.style.height = b.cell * (group.mega ? 520 : 300) + "%";
      this.fxLayer.appendChild(flash);
      flash.animate([
        { transform: "translate(-50%, -50%) scale(.3)", opacity: 0.95 },
        { transform: "translate(-50%, -50%) scale(1.15)", opacity: 0 }
      ], { duration: 460, easing: "cubic-bezier(.2,.7,.3,1)" }).onfinish = function () { flash.remove(); };
      cx = b.x;
      cy = b.y;
    }
    if (group.points) this.floatText("+" + group.points, "points", cx, cy, Math.max(15, cell * side * 0.3), 0);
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

  HTMLActuator.prototype.particle = function (center, color, side, power) {
    power = power || 1;
    var p = document.createElement("div");
    p.className = "particle c-" + color;
    var size = center.cell * (0.06 + Math.random() * 0.08);
    p.style.width = p.style.height = size * 100 + "%";
    p.style.left = center.x * 100 + "%";
    p.style.top = center.y * 100 + "%";
    this.fxLayer.appendChild(p);

    var angle = Math.random() * Math.PI * 2;
    var dist = center.cell * side * (0.35 + Math.random() * 0.45) * power;
    var dx = Math.cos(angle) * dist;
    var dy = Math.sin(angle) * dist;
    var spin = (Math.random() - 0.5) * 180;

    p.animate([
      { transform: "translate(-50%, -50%) rotate(0deg) scale(1)", opacity: 1 },
      { transform: "translate(calc(-50% + " + dx + "px), calc(-50% + " + dy + "px)) rotate(" + spin + "deg) scale(.6)", opacity: 0 }
    ], { duration: 420 + Math.random() * 200, easing: "cubic-bezier(.2,.7,.3,1)" }).onfinish = function () { p.remove(); };
  };

  HTMLActuator.prototype.shake = function (strength) {
    var s = Math.min(this.m.shake * 1.6, this.m.shake * strength);
    if (!s) return;
    this.animate(this.board, [
      { transform: "translate(0, 0)" },
      { transform: "translate(" + -s + "px, " + s * 0.4 + "px)" },
      { transform: "translate(" + s * 0.8 + "px, " + -s * 0.3 + "px)" },
      { transform: "translate(" + -s * 0.5 + "px, " + -s * 0.2 + "px)" },
      { transform: "translate(" + s * 0.25 + "px, " + s * 0.2 + "px)" },
      { transform: "translate(0, 0)" }
    ], { duration: 320, easing: "ease-out" });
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

  // ---- timer ------------------------------------------------------------------

  // The bar under Next fills up until the next tile comes on its own
  // (0: no timer running).
  HTMLActuator.prototype.showTimer = function (ms) {
    var bar = this.timerBar;
    if (!bar) return;
    bar.classList.remove("is-running");
    if (!ms) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    bar.style.setProperty("--t", ms + "ms");
    bar.classList.toggle("is-fast", ms < 1600);
    void bar.offsetWidth; // restart the fill
    bar.classList.add("is-running");
  };

  // ---- score ----------------------------------------------------------------

  HTMLActuator.prototype.setScore = function (score, delay, animated) {
    var self = this;
    var from = this.shownScore;
    this.shownScore = score;
    cancelAnimationFrame(this.countFrame);

    if (!animated || score <= from) {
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
    } else if (type === "move" || type === "tick") {
      timing = this.renderMove(info);
    } else if (type === "undo") {
      this.renderUndo(info);
      this.sound.play("undo");
    }

    var played = type === "move" || type === "tick";
    if (played && info.newColor) {
      this.later(timing.spawn, function () { self.announceColor(info.newColor); });
    }
    this.setScore(info.score, timing.clear, played);
    this.setNext(info.next, played ? timing.spawn : 0);
    this.bestValue.textContent = info.best;
    this.bestBox.classList.toggle("is-record", info.newBest);
    this.undoButton.disabled = !info.canUndo;

    // Dialogs
    this.hideConfirm();
    this.board.classList.remove("is-over");
    this.hideDialog(this.overlay);
    if (info.over) {
      this.later(played ? OVER_DELAY + timing.spawn : 0, function () {
        self.overlayScore.textContent = info.score;
        self.overlayBest.hidden = !info.newBest;
        self.board.classList.add("is-over");
        self.showDialog(self.overlay, played);
        if (played) {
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
  // A group bursts as one piece: when it lights up, its tiles and joints
  // move into one wrapper that scales and fades around the group's center
  // (the wrapper is drawn as a single layer, so where tiles and joints
  // overlap nothing shows through as it fades).
  HTMLActuator.prototype.scheduleBurst = function (group, els, at) {
    var self = this;
    var piece = null;
    this.later(at - CHARGE, function () {
      piece = self.gather(group, els);
      self.animate(piece, [
        { filter: "brightness(1)", transform: "scale(1)" },
        { filter: "brightness(1.25)", transform: "scale(" + self.m.swell + ")" }
      ], { duration: CHARGE, easing: "ease-out", fill: "forwards" });
    });
    this.later(at, function () {
      self.burst(group, piece || self.gather(group, els));
      if (self.finalPairs) self.applyGlue(self.finalPairs, 0);
    });
  };

  // Moves a group's elements into one wrapper centered on the group (on the
  // bomb, for a blast).
  HTMLActuator.prototype.gather = function (group, els) {
    var self = this;
    var piece = document.createElement("div");
    piece.className = "burst-piece";
    var cx = 0, cy = 0;
    if (group.bomb) {
      var b = this.center(group.bomb.x, group.bomb.y);
      cx = b.x;
      cy = b.y;
    } else {
      group.tiles.forEach(function (t) {
        var c = self.center(t.x, t.y);
        cx += c.x / group.tiles.length;
        cy += c.y / group.tiles.length;
      });
    }
    piece.style.transformOrigin = cx * 100 + "% " + cy * 100 + "%";
    this.tileLayer.appendChild(piece);
    els.forEach(function (el) {
      // A piece that formed on this very move bursts whole: finish its
      // sticking (and any landing wobble) at once.
      el.classList.remove("is-waiting");
      // (Endless animations, like a rainbow tile's spin, keep running.)
      (el.getAnimations ? el.getAnimations({ subtree: true }) : []).forEach(function (a) {
        var end = a.effect && a.effect.getComputedTiming().endTime;
        if (isFinite(end)) a.finish();
      });
      self.dying.delete(el);
      piece.appendChild(el);
    });
    this.dying.add(piece);
    return piece;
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
    // Joints go with the group, including joints to a tile that stays (a
    // bomb blast can take one tile of a glued pair).
    this.bridges.forEach(function (el, key) {
      var parts = key.split("-").map(Number);
      if (ids.has(parts[0]) || ids.has(parts[1])) {
        els.push(el);
        self.bridges.delete(key);
      }
    });
    return els;
  };

  HTMLActuator.prototype.renderMove = function (info) {
    var self = this;
    this.finalPairs = Logic.findPairs(info.size, info.tiles);
    var groups = info.groups.filter(function (g) { return !g.late; });
    var late = info.groups.filter(function (g) { return g.late; });
    var clearing = new Set();
    groups.forEach(function (g) {
      g.tiles.forEach(function (t) { clearing.add(t.id); });
    });

    var tick = info.type === "tick";
    if (tick) {
      this.sound.play("drop");
    } else {
      this.sound.play("move");
      // The tock of tiles stopping; a move that bursts something has its own sound.
      if (!info.groups.length) this.later(this.m.slide * 0.8, function () { self.sound.play("land"); });
    }

    // Slide every tile (including the ones about to burst)
    var moved = new Map(); // tile id -> cells travelled
    info.slid.forEach(function (t) {
      var el = self.tiles.get(t.id) || self.makeTile(t);
      var distance = Math.abs(Number(el.style.getPropertyValue("--x")) - t.x) +
                     Math.abs(Number(el.style.getPropertyValue("--y")) - t.y);
      if (distance) moved.set(t.id, distance);
      place(el, t.x, t.y);
    });

    // Glue: one piece per pair after the slide, including pairs inside
    // groups that are about to burst (they burst as one piece). New pairs
    // play the sticking animation.
    var glued = new Set(this.bridges.keys());
    var pairs = Logic.findPairs(info.size, info.slid);
    this.syncBridges(pairs, this.m.slide * 0.75);

    // Pieces that moved come to a stop and land as one: a single tile, a
    // glued pair with its backing, or a bigger piece (which only springs
    // back, since its tiles can't squash around one center). Tiles that just
    // stuck together play the sticking animation instead.
    var fresh = new Set();
    pairs.forEach(function (p) {
      if (glued.has(pairKey(p[0], p[1]))) return;
      fresh.add(p[0].id);
      fresh.add(p[1].id);
    });
    Logic.pieces(info.size, info.slid).forEach(function (piece) {
      var lead = piece[0];
      if (!moved.has(lead.id) || clearing.has(lead.id)) return;
      if (piece.some(function (t) { return fresh.has(t.id); })) return;
      var ids = new Set(piece.map(function (t) { return t.id; }));
      var parts = piece.map(function (t) { return self.tiles.get(t.id); });
      self.bridges.forEach(function (el, key) {
        var k = key.split("-");
        if (ids.has(Number(k[0]))) parts.push(el);
      });
      self.land(parts.map(function (el) { return el.firstElementChild; }), info.direction,
        moved.get(lead.id), piece.length > 2);
    });

    var burstAt = this.m.slide + CHARGE;
    var cleared = 0;
    groups.forEach(function (g) {
      cleared += g.tiles.length;
      self.scheduleBurst(g, self.takeGroupElements(g), burstAt);
    });

    // New tiles (one, sometimes two). One that lands where a group just
    // burst waits for the burst.
    var spawned = info.spawned;
    var spawnAt = tick ? 0 : groups.length ? burstAt + 40 : this.m.slide;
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

    this.updateTimers(info.slid, this.m.slide);

    // Shapes mode: each earned bomb drops in where its shape burst. The label
    // sits over the middle of a square, over the bomb itself otherwise.
    (info.bombsEarned || []).forEach(function (earned) {
      var dropAt = (earned.late ? lateAt : burstAt) + 120;
      self.addSpawn(earned.tile, dropAt);
      self.later(dropAt, function () {
        var a = self.center(earned.corner.x, earned.corner.y);
        var b = earned.shape === "square" ? self.center(earned.corner.x + 1, earned.corner.y + 1) : a;
        var side = self.board.getBoundingClientRect().width;
        self.floatText("Bomb!", "bomb-earned", (a.x + b.x) / 2, (a.y + b.y) / 2 - a.cell * 0.6, Math.max(18, side * 0.06), 0);
      });
    });

    var firstBurst = groups.length ? burstAt : late.length ? lateAt : 0;
    if (firstBurst) {
      this.later(firstBurst, function () {
        var boom = info.groups.some(function (g) { return g.bomb; });
        var megas = info.groups.filter(function (g) { return g.mega; });
        var mega = megas.length > 0;
        if (boom) self.sound.play(mega ? "mega" : "boom");
        if (mega) {
          // Between the blasting bombs, a row and a half off them (toward the
          // middle of the board), clear of their "+N".
          var at = { x: 0, y: 0 }, cell = self.center(0, 0).cell;
          megas.forEach(function (g) { var c = self.center(g.bomb.x, g.bomb.y); at.x += c.x / megas.length; at.y += c.y / megas.length; });
          var y = at.y < 0.5 ? at.y + cell * 1.6 : at.y - cell * 1.6;
          var side = self.board.getBoundingClientRect().width;
          self.floatText("MEGA!", "bomb-earned mega", Math.min(0.8, Math.max(0.2, at.x)), y, Math.max(26, side * 0.1), 80);
        }
        if (!boom || info.groups.length > 1) self.sound.play("burst", { size: cleared, combo: info.multiplier });
        self.sound.vibrate(Math.min(60, 15 + (info.multiplier - 1) * 12));
        if (info.multiplier > 1) self.combo(info.multiplier);
        if (mega) {
          self.shake(1.6);
        } else if (info.multiplier > 1 || cleared >= 4 || info.groups.length > 1) {
          self.shake(0.6 + Math.max(0, cleared - 3) * 0.2 + (info.multiplier - 1) * 0.25);
        } else if (boom) {
          self.shake(1);
        }
      });
    }

    return { clear: firstBurst, spawn: late.length ? lateAt : spawnEnd };
  };

  // A color joined the game (More colors setting).
  HTMLActuator.prototype.announceColor = function (color) {
    var side = this.board.getBoundingClientRect().width;
    var label = document.createElement("div");
    label.className = "new-color c-" + color;
    label.innerHTML = '<span class="swatch"></span>New color';
    label.style.left = "50%";
    label.style.top = "50%";
    label.style.fontSize = Math.max(18, side * 0.06) + "px";
    this.fxLayer.appendChild(label);
    label.animate([
      { transform: "translate(-50%, -30%)", opacity: 0 },
      { transform: "translate(-50%, -50%)", opacity: 1, offset: 0.15 },
      { transform: "translate(-50%, -50%)", opacity: 1, offset: 0.8 },
      { transform: "translate(-50%, -70%)", opacity: 0 }
    ], { duration: 1600, easing: "ease-out" }).onfinish = function () { label.remove(); };
    this.sound.play("toggle");
  };

  HTMLActuator.prototype.combo = function (multiplier) {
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
        self.popIn(el, self.m.slide * 0.6);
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

    this.syncBridges(Logic.findPairs(info.size, info.tiles), this.m.slide * 0.75);
    this.updateTimers(info.tiles, 0);
  };

  root.HTMLActuator = HTMLActuator;
})(this);
