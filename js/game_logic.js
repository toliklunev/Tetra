// Pure game rules: no DOM, no storage. Works in the browser and in Node.
//
// A tile is { id, x, y, color }. Colors are 1-based indexes into the
// weights array ("colorsVariability" in the config).
(function (root) {
  "use strict";

  // 0: up, 1: right, 2: down, 3: left
  var VECTORS = [
    { x: 0, y: -1 },
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: -1, y: 0 }
  ];

  var NEIGHBORS = [
    { x: 1, y: 0 },
    { x: -1, y: 0 },
    { x: 0, y: 1 },
    { x: 0, y: -1 }
  ];

  // Smallest connected group of one color that bursts (by default; bigger
  // boards can ask for more, see "boards" in inicialization.json).
  var MIN_GROUP = 3;

  function board(size, tiles) {
    var cells = [];
    for (var x = 0; x < size; x++) {
      cells.push(new Array(size).fill(null));
    }
    tiles.forEach(function (tile) {
      cells[tile.x][tile.y] = tile;
    });
    return cells;
  }

  function inside(size, x, y) {
    return x >= 0 && y >= 0 && x < size && y < size;
  }

  // Slide every tile to the wall in the given direction. Tiles never combine.
  // Neighbors of one color that sit side by side across the direction of the
  // move are glued: they stop together, at the position of the one that is
  // held back the most. Returns a Map of tile id -> { x, y }.
  function slide(size, tiles, direction) {
    var v = VECTORS[direction];
    var vertical = v.x === 0;
    var toWall = vertical ? v.y < 0 : v.x < 0;

    function rankOf(t) {
      var p = vertical ? t.y : t.x;
      return toWall ? p : size - 1 - p;
    }
    function lineOf(t) {
      return vertical ? t.x : t.y;
    }
    function position(line, rank) {
      var p = toWall ? rank : size - 1 - rank;
      return vertical ? { x: line, y: p } : { x: p, y: line };
    }

    var ranks = [];
    for (var r = 0; r < size; r++) ranks.push([]);
    tiles.forEach(function (t) {
      ranks[rankOf(t)].push(t);
    });

    var nextFree = new Array(size).fill(0); // per line: first free rank
    var result = new Map();

    ranks.forEach(function (row) {
      row.sort(function (a, b) { return lineOf(a) - lineOf(b); });

      var i = 0;
      while (i < row.length) {
        var j = i;
        while (j + 1 < row.length &&
               lineOf(row[j + 1]) === lineOf(row[j]) + 1 &&
               row[j + 1].color === row[i].color) {
          j++;
        }

        var group = row.slice(i, j + 1);
        var target = Math.max.apply(null, group.map(function (t) {
          return nextFree[lineOf(t)];
        }));

        group.forEach(function (t) {
          nextFree[lineOf(t)] = target + 1;
          result.set(t.id, position(lineOf(t), target));
        });
        i = j + 1;
      }
    });

    return result;
  }

  function moved(tiles, positions) {
    return tiles.some(function (t) {
      var p = positions.get(t.id);
      return p.x !== t.x || p.y !== t.y;
    });
  }

  // Connected groups (4-neighborhood) of one color with at least
  // `minGroup` tiles.
  function findGroups(size, tiles, minGroup) {
    minGroup = minGroup || MIN_GROUP;
    var cells = board(size, tiles);
    var seen = new Set();
    var groups = [];

    tiles.forEach(function (start) {
      if (seen.has(start.id)) return;

      var group = [];
      var stack = [start];
      seen.add(start.id);

      while (stack.length) {
        var t = stack.pop();
        group.push(t);
        NEIGHBORS.forEach(function (d) {
          var x = t.x + d.x, y = t.y + d.y;
          if (!inside(size, x, y)) return;
          var n = cells[x][y];
          if (n && n.color === start.color && !seen.has(n.id)) {
            seen.add(n.id);
            stack.push(n);
          }
        });
      }

      if (group.length >= minGroup) groups.push(group);
    });

    return groups;
  }

  // 3 tiles: 3 points, 4: 8, 5: 15, 6: 24 ...
  function groupPoints(count) {
    return count * (count - 2);
  }

  // Pairs of glued neighbors (same color, side by side). Used for drawing.
  function findPairs(size, tiles) {
    var cells = board(size, tiles);
    var pairs = [];
    tiles.forEach(function (t) {
      [{ x: 1, y: 0 }, { x: 0, y: 1 }].forEach(function (d) {
        var x = t.x + d.x, y = t.y + d.y;
        if (!inside(size, x, y)) return;
        var n = cells[x][y];
        if (n && n.color === t.color) pairs.push([t, n]);
      });
    });
    return pairs;
  }

  // Pick a cell and a color for a new tile. A new tile never lands next to a
  // tile of its own color. Every allowed (cell, color) pair is weighted by the
  // color's weight, which matches the original "retry until it fits" spawn.
  function chooseSpawn(size, tiles, weights, random) {
    random = random || Math.random;
    var cells = board(size, tiles);
    var options = [];
    var total = 0;

    for (var x = 0; x < size; x++) {
      for (var y = 0; y < size; y++) {
        if (cells[x][y]) continue;

        var near = new Set();
        NEIGHBORS.forEach(function (d) {
          var nx = x + d.x, ny = y + d.y;
          if (inside(size, nx, ny) && cells[nx][ny]) near.add(cells[nx][ny].color);
        });

        for (var c = 0; c < weights.length; c++) {
          if (weights[c] > 0 && !near.has(c + 1)) {
            options.push({ x: x, y: y, color: c + 1, weight: weights[c] });
            total += weights[c];
          }
        }
      }
    }

    if (!options.length) {
      // Every free cell touches every color (only possible with very few
      // colors). Fall back to any free cell with a weighted color.
      var free = [];
      for (var fx = 0; fx < size; fx++) {
        for (var fy = 0; fy < size; fy++) {
          if (!cells[fx][fy]) free.push({ x: fx, y: fy });
        }
      }
      if (!free.length) return null;
      var cell = free[Math.floor(random() * free.length)];
      return { x: cell.x, y: cell.y, color: weightedColor(weights, random) };
    }

    var roll = random() * total;
    for (var i = 0; i < options.length; i++) {
      roll -= options[i].weight;
      if (roll < 0) return options[i];
    }
    return options[options.length - 1];
  }

  // Cell for a tile whose color is already known (shown as "Next"): a free
  // cell that doesn't touch the same color if there is one, else any free cell.
  function chooseCell(size, tiles, color, random) {
    random = random || Math.random;
    var cells = board(size, tiles);
    var good = [];
    var free = [];

    for (var x = 0; x < size; x++) {
      for (var y = 0; y < size; y++) {
        if (cells[x][y]) continue;
        free.push({ x: x, y: y });
        var touches = NEIGHBORS.some(function (d) {
          var nx = x + d.x, ny = y + d.y;
          return inside(size, nx, ny) && cells[nx][ny] && cells[nx][ny].color === color;
        });
        if (!touches) good.push({ x: x, y: y });
      }
    }

    var pool = good.length ? good : free;
    if (!pool.length) return null;
    return pool[Math.floor(random() * pool.length)];
  }

  // Score multiplier: +1 for every move in a row that cleared something
  // (the streak includes the current move) and +1 for every extra group
  // cleared by the same move.
  function comboMultiplier(streak, groupCount) {
    return groupCount ? streak + groupCount - 1 : 0;
  }

  function weightedColor(weights, random) {
    random = random || Math.random;
    var total = weights.reduce(function (s, w) { return s + w; }, 0);
    var roll = random() * total;
    for (var i = 0; i < weights.length; i++) {
      roll -= weights[i];
      if (roll < 0) return i + 1;
    }
    return weights.length;
  }

  // Colors of the tiles that appear after the next move: usually one tile,
  // sometimes two (with probability `double`).
  function nextSpawn(weights, double, random) {
    random = random || Math.random;
    var colors = [weightedColor(weights, random)];
    if (double > 0 && random() < double) colors.push(weightedColor(weights, random));
    return colors;
  }

  function canMove(size, tiles) {
    for (var d = 0; d < 4; d++) {
      if (moved(tiles, slide(size, tiles, d))) return true;
    }
    return false;
  }

  var api = {
    VECTORS: VECTORS,
    MIN_GROUP: MIN_GROUP,
    slide: slide,
    moved: moved,
    findGroups: findGroups,
    findPairs: findPairs,
    groupPoints: groupPoints,
    comboMultiplier: comboMultiplier,
    chooseSpawn: chooseSpawn,
    chooseCell: chooseCell,
    nextColor: weightedColor,
    nextSpawn: nextSpawn,
    canMove: canMove
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.TetraLogic = api;
  }
})(this);
