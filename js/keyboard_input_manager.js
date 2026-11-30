// Keyboard, swipes (touch or mouse drag on the board) and buttons.
// Emits: move(direction), undo(), restart(), restart-now(), cancel(),
// size(n), toggle(name), install().
(function (root) {
  "use strict";

  var KEYS = {
    ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 3,
    w: 0, d: 1, s: 2, a: 3,
    k: 0, l: 1, j: 2, h: 3
  };

  var SWIPE_THRESHOLD = 24; // px

  function KeyboardInputManager(options) {
    this.events = {};
    this.board = options.board;
    this.listen();
  }

  KeyboardInputManager.prototype.on = function (event, callback) {
    (this.events[event] = this.events[event] || []).push(callback);
  };

  KeyboardInputManager.prototype.emit = function (event, data) {
    (this.events[event] || []).forEach(function (callback) { callback(data); });
  };

  KeyboardInputManager.prototype.listen = function () {
    var self = this;

    document.addEventListener("keydown", function (event) {
      self.emit("gesture");
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      var target = event.target;
      if (target && (target.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName))) return;

      var key = event.key.length === 1 ? event.key.toLowerCase() : event.key;

      if (key === "Escape") {
        self.emit("cancel");
      } else if (KEYS.hasOwnProperty(key)) {
        event.preventDefault();
        self.emit("move", KEYS[key]);
      } else if (key === "z" || key === "Backspace") {
        event.preventDefault();
        self.emit("undo");
      } else if (key === "r") {
        event.preventDefault();
        self.emit("restart");
      } else if (key === "m") {
        self.emit("toggle", "sound");
      } else if (/^[3-9]$/.test(key)) {
        self.emit("size", Number(key));
      }
    });

    document.addEventListener("click", function (event) {
      // A click on the dimmed area around the "New game?" card cancels it.
      if (event.target.classList && event.target.classList.contains("confirm")) {
        self.emit("cancel");
        return;
      }

      var button = event.target.closest("[data-action]");
      if (!button || button.disabled) return;

      var action = button.getAttribute("data-action");
      if (action === "size") {
        self.emit("size", Number(button.getAttribute("data-size")));
      } else if (action === "toggle") {
        self.emit("toggle", button.getAttribute("data-setting"));
      } else if (action === "choose") {
        self.emit("choose", { setting: button.getAttribute("data-setting"), value: button.getAttribute("data-value") });
      } else {
        self.emit(action);
      }
    });

    document.addEventListener("pointerdown", function () { self.emit("gesture"); }, true);

    // Swipes: pointer events cover touch, pen and mouse drag.
    var start = null;

    this.board.addEventListener("pointerdown", function (event) {
      if (!event.isPrimary || event.button > 0) return;
      if (event.target.closest("button, .dialog")) return;
      start = { x: event.clientX, y: event.clientY, id: event.pointerId };
      try { self.board.setPointerCapture(event.pointerId); } catch (e) { /* ignore */ }
      event.preventDefault();
    });

    function finish(event) {
      if (!start || event.pointerId !== start.id) return;
      var dx = event.clientX - start.x;
      var dy = event.clientY - start.y;
      start = null;

      if (event.type === "pointercancel") return;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD) return;
      self.emit("move", Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0));
    }

    this.board.addEventListener("pointerup", finish);
    this.board.addEventListener("pointercancel", finish);
  };

  root.KeyboardInputManager = KeyboardInputManager;
})(this);
