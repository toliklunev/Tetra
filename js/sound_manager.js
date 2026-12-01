// Short synthesized sounds (Web Audio, no files) and vibration on phones.
// Both follow one on/off setting.
(function (root) {
  "use strict";

  // C major pentatonic from C5: pleasant in any order.
  var SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093];

  function SoundManager(enabled) {
    this.enabled = enabled;
    this.touched = false;
    var self = this;
    if (root.document) {
      root.document.addEventListener("pointerdown", function (event) {
        if (event.pointerType && event.pointerType !== "mouse") self.touched = true;
      }, true);
    }
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
  }

  SoundManager.prototype.setEnabled = function (enabled) {
    this.enabled = enabled;
    if (enabled) {
      this.unlock();
      this.play("toggle");
    }
  };

  // Browsers only start audio after a user gesture; call this from one.
  SoundManager.prototype.unlock = function () {
    if (!this.enabled) return;
    var ctx = this.context();
    if (ctx && ctx.state === "suspended") ctx.resume();
  };

  SoundManager.prototype.context = function () {
    if (this.ctx) return this.ctx;
    var Ctx = root.AudioContext || root.webkitAudioContext;
    if (!Ctx) return null;
    try {
      this.ctx = new Ctx();
    } catch (error) {
      return null;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    return this.ctx;
  };

  SoundManager.prototype.tone = function (freq, at, duration, options) {
    options = options || {};
    var ctx = this.ctx;
    var start = ctx.currentTime + (at || 0);
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = options.type || "triangle";
    osc.frequency.setValueAtTime(freq, start);
    if (options.to) osc.frequency.exponentialRampToValueAtTime(options.to, start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(options.gain || 0.1, start + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  };

  SoundManager.prototype.noise = function (at, duration, options) {
    options = options || {};
    var ctx = this.ctx;
    if (!this.noiseBuffer) {
      var length = Math.floor(ctx.sampleRate * 0.4);
      this.noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
      var data = this.noiseBuffer.getChannelData(0);
      for (var i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    }
    var start = ctx.currentTime + (at || 0);
    var source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    var filter = ctx.createBiquadFilter();
    filter.type = options.filter || "bandpass";
    filter.frequency.setValueAtTime(options.freq || 1500, start);
    if (options.to) filter.frequency.exponentialRampToValueAtTime(options.to, start + duration);
    filter.Q.value = options.q || 0.8;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(options.gain || 0.08, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    source.start(start);
    source.stop(start + duration + 0.02);
  };

  SoundManager.prototype.play = function (name, options) {
    if (!this.enabled) return;
    var ctx = this.context();
    if (!ctx || ctx.state !== "running") return;
    options = options || {};

    switch (name) {
      case "move":
        // A soft swish as the tiles start to slide
        this.noise(0, 0.07, { freq: 450, to: 1400, q: 0.5, gain: 0.2 });
        this.tone(130, 0, 0.05, { type: "sine", to: 95, gain: 0.03 });
        break;
      case "land":
        // A light wooden tock when they stop
        this.tone(280, 0, 0.06, { type: "triangle", to: 190, gain: 0.1 });
        this.noise(0, 0.02, { filter: "highpass", freq: 3000, gain: 0.02 });
        break;
      case "drop":
        // A tile that came on its own, with the timer
        this.tone(520, 0, 0.09, { type: "sine", to: 390, gain: 0.06 });
        break;
      case "stick":
        // A small plip when two tiles stick together
        this.tone(700, 0, 0.07, { type: "sine", to: 1050, gain: 0.08 });
        break;
      case "bump":
        this.tone(110, 0, 0.09, { type: "sine", to: 80, gain: 0.1 });
        break;
      case "undo":
        this.tone(520, 0, 0.1, { to: 330, gain: 0.06 });
        break;
      case "burst": {
        // Higher and fuller for bigger groups and combos.
        var step = Math.min(SCALE.length - 5, Math.max(0, (options.size || 3) - 3) + ((options.combo || 1) - 1) * 2);
        this.tone(SCALE[step], 0, 0.22, { gain: 0.08 });
        this.tone(SCALE[step + 2], 0.05, 0.24, { gain: 0.07 });
        this.tone(SCALE[step + 4], 0.1, 0.3, { gain: 0.06 });
        if ((options.combo || 1) > 1) this.tone(SCALE[step + 4] * 2, 0.17, 0.3, { type: "sine", gain: 0.035 });
        break;
      }
      case "boom":
        this.noise(0, 0.45, { filter: "lowpass", freq: 600, q: 0.7, gain: 0.22 });
        this.tone(90, 0, 0.4, { type: "sine", to: 40, gain: 0.18 });
        this.vibrate(70);
        break;
      case "mega":
        this.noise(0, 0.8, { filter: "lowpass", freq: 420, q: 0.6, gain: 0.3 });
        this.noise(0.05, 0.35, { filter: "bandpass", freq: 1200, to: 300, q: 0.7, gain: 0.12 });
        this.tone(70, 0, 0.7, { type: "sine", to: 28, gain: 0.24 });
        this.vibrate([90, 40, 120]);
        break;
      case "over":
        this.tone(392, 0, 0.3, { gain: 0.08 });
        this.tone(329.63, 0.16, 0.3, { gain: 0.08 });
        this.tone(261.63, 0.32, 0.5, { gain: 0.08 });
        break;
      case "record":
        [0, 2, 4, 5].forEach(function (n, i) {
          this.tone(SCALE[n], i * 0.11, 0.35, { gain: 0.08 });
        }, this);
        break;
      case "new":
        this.tone(SCALE[0], 0, 0.12, { gain: 0.06 });
        this.tone(SCALE[2], 0.07, 0.16, { gain: 0.06 });
        break;
      case "toggle":
        this.tone(880, 0, 0.08, { type: "sine", gain: 0.06 });
        break;
    }
  };

  // Vibration only after the screen was touched: phones need a tap first,
  // and on a computer there is nothing to vibrate.
  SoundManager.prototype.vibrate = function (pattern) {
    if (!this.enabled || !this.touched || !root.navigator || !root.navigator.vibrate) return;
    try {
      root.navigator.vibrate(pattern);
    } catch (error) { /* ignore */ }
  };

  root.SoundManager = SoundManager;
})(this);
