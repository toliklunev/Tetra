// Pure game rules: no DOM, no storage. Works in the browser and in Node.
//
// A tile is { id, x, y, color }. Colors are 1-based indexes into the
// weights array ("colorsVariability" in the config). Special tiles have
// color 0 and a `kind`:
//   "rainbow" - matches any color in a group, never glues;
//   "bomb"    - blows up the 3x3 square around it when its `timer` (moves
//               left) runs out; never glues, never part of a group.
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

  // Ordinary tiles of one color glue to each other; special tiles never do.
  function glues(a, b) {
    return !a.kind && !b.kind && a.color === b.color;
  }

  // Would a tile of `color` here count as part of a group with `other`?
  function matches(color, other) {
    return other.kind === "rainbow" || (!other.kind && other.color === color);
  }

  // Glued pieces: connected tiles that glue to each other (one color, not
  // special). A lone tile is a piece of one.
  function pieces(size, tiles) {
    var cells = board(size, tiles);
    var seen = new Set();
    var result = [];
    tiles.forEach(function (start) {
      if (seen.has(start.id)) return;
      var piece = [];
      var stack = [start];
      seen.add(start.id);
      while (stack.length) {
        var t = stack.pop();
        piece.push(t);
        NEIGHBORS.forEach(function (d) {
          var x = t.x + d.x, y = t.y + d.y;
          if (!inside(size, x, y)) return;
          var n = cells[x][y];
          if (n && !seen.has(n.id) && glues(n, t)) {
            seen.add(n.id);
            stack.push(n);
          }
        });
      }
      result.push(piece);
    });
    return result;
  }

  // Slide every tile to the wall in the given direction. Tiles never combine.
  // Glued pieces move as one solid shape: a piece stops as soon as any of its
  // tiles is blocked, so tiles of one color that touch never come apart.
  // With `catchOn`, a sliding piece that passes right by a tile of its color
  // that has already stopped catches on to it and stops there.
  // Returns a Map of tile id -> { x, y }.
  function slide(size, tiles, direction, catchOn) {
    var v = VECTORS[direction];
    var owner = [];
    for (var x = 0; x < size; x++) owner.push(new Array(size).fill(-1));

    var list = pieces(size, tiles).map(function (piece, i) {
      var cells = piece.map(function (t) {
        owner[t.x][t.y] = i;
        return { id: t.id, x: t.x, y: t.y, color: t.color, kind: t.kind };
      });
      // How close the piece is to the wall it slides toward (front first)
      var front = Math.min.apply(null, cells.map(function (c) {
        return v.x ? (v.x > 0 ? size - 1 - c.x : c.x) : (v.y > 0 ? size - 1 - c.y : c.y);
      }));
      return { index: i, cells: cells, front: front };
    });
    list.sort(function (a, b) { return a.front - b.front; });

    function canStep(piece) {
      return piece.cells.every(function (c) {
        var x = c.x + v.x, y = c.y + v.y;
        return inside(size, x, y) && (owner[x][y] === -1 || owner[x][y] === piece.index);
      });
    }

    function step(piece) {
      piece.cells.forEach(function (c) { owner[c.x][c.y] = -1; });
      piece.cells.forEach(function (c) {
        c.x += v.x;
        c.y += v.y;
        owner[c.x][c.y] = piece.index;
      });
    }

    if (catchOn) {
      slideCatching(list, owner, canStep, step, size);
    } else {
      // Front pieces first; repeat until nothing moves (a piece can be freed
      // by one that moved after it).
      var movedAny = true;
      while (movedAny) {
        movedAny = false;
        list.forEach(function (piece) {
          while (canStep(piece)) {
            step(piece);
            movedAny = true;
          }
        });
      }
    }

    var result = new Map();
    list.forEach(function (piece) {
      piece.cells.forEach(function (c) { result.set(c.id, { x: c.x, y: c.y }); });
    });
    return result;
  }

  // All pieces slide together, one cell per tick. A piece that can't move
  // in a tick has stopped for good. After each tick, a moving piece that sits
  // side by side with a stopped tile of its color catches on and stops too.
  function slideCatching(list, owner, canStep, step, size) {
    var byIndex = {};
    list.forEach(function (piece) { byIndex[piece.index] = piece; });
    var stopped = new Set();

    function tileAt(x, y) {
      var piece = byIndex[owner[x][y]];
      if (!piece) return null;
      for (var i = 0; i < piece.cells.length; i++) {
        if (piece.cells[i].x === x && piece.cells[i].y === y) return piece.cells[i];
      }
      return null;
    }

    function catches(piece) {
      return piece.cells.some(function (c) {
        return NEIGHBORS.some(function (d) {
          var x = c.x + d.x, y = c.y + d.y;
          if (!inside(size, x, y)) return false;
          var other = owner[x][y];
          if (other === -1 || other === piece.index || !stopped.has(other)) return false;
          var t = tileAt(x, y);
          return t && glues(t, c);
        });
      });
    }

    for (var guard = 0; guard < size * size + 1; guard++) {
      // One tick: move every piece that can move one cell (repeat within the
      // tick, since a piece can be freed by one that moved after it).
      var movedNow = new Set();
      var progress = true;
      while (progress) {
        progress = false;
        list.forEach(function (piece) {
          if (stopped.has(piece.index) || movedNow.has(piece.index) || !canStep(piece)) return;
          step(piece);
          movedNow.add(piece.index);
          progress = true;
        });
      }
      list.forEach(function (piece) {
        if (!movedNow.has(piece.index)) stopped.add(piece.index);
      });
      if (!movedNow.size) break;

      // Catching can chain: a piece that just caught on can catch the next.
      var changed = true;
      while (changed) {
        changed = false;
        list.forEach(function (piece) {
          if (stopped.has(piece.index) || !catches(piece)) return;
          stopped.add(piece.index);
          changed = true;
        });
      }
    }
  }

  function moved(tiles, positions) {
    return tiles.some(function (t) {
      var p = positions.get(t.id);
      return p.x !== t.x || p.y !== t.y;
    });
  }

  // Connected groups (4-neighborhood) of one color with at least
  // `minGroup` tiles. Rainbow tiles count as any color, so one rainbow tile
  // can belong to groups of different colors. A group needs at least one
  // tile of its color (rainbows alone don't burst).
  function findGroups(size, tiles, minGroup) {
    minGroup = minGroup || MIN_GROUP;
    var cells = board(size, tiles);
    var groups = [];
    var colors = [];
    tiles.forEach(function (t) {
      if (!t.kind && colors.indexOf(t.color) === -1) colors.push(t.color);
    });

    colors.forEach(function (color) {
      var seen = new Set();
      tiles.forEach(function (start) {
        if (start.kind || start.color !== color || seen.has(start.id)) return;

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
            if (n && matches(color, n) && !seen.has(n.id)) {
              seen.add(n.id);
              stack.push(n);
            }
          });
        }

        if (group.length >= minGroup) groups.push(group);
      });
    });

    return groups;
  }

  // The top-left corner of a 2x2 square inside a group, or null.
  function findSquare(group) {
    var shape = findShape(group);
    return shape && shape.kind === "square" ? shape.cell : null;
  }

  // A shape inside a group that earns a bomb, and the cell the bomb lands
  // on: a cross of five (its center), a zigzag of six, a staircase of
  // alternating side and down steps (its middle), or a 2x2 square (its
  // top-left corner). Returns { kind, cell } or null.
  function findShape(group) {
    var at = new Set(group.map(function (t) { return t.x + ":" + t.y; }));
    var has = function (x, y) { return at.has(x + ":" + y); };
    var i, x, y;

    for (i = 0; i < group.length; i++) {
      x = group[i].x; y = group[i].y;
      if (has(x + 1, y) && has(x - 1, y) && has(x, y + 1) && has(x, y - 1)) {
        return { kind: "cross", cell: { x: x, y: y } };
      }
    }

    var steps = [];
    [1, -1].forEach(function (sx) {
      [1, -1].forEach(function (sy) {
        steps.push([{ x: sx, y: 0 }, { x: 0, y: sy }]);
        steps.push([{ x: 0, y: sy }, { x: sx, y: 0 }]);
      });
    });
    for (i = 0; i < group.length; i++) {
      for (var k = 0; k < steps.length; k++) {
        var cells = [{ x: group[i].x, y: group[i].y }];
        for (var n = 0; n < 5; n++) {
          var d = steps[k][n % 2], last = cells[cells.length - 1];
          cells.push({ x: last.x + d.x, y: last.y + d.y });
        }
        if (cells.every(function (c) { return has(c.x, c.y); })) {
          return { kind: "zigzag", cell: cells[2] };
        }
      }
    }

    for (i = 0; i < group.length; i++) {
      x = group[i].x; y = group[i].y;
      if (has(x + 1, y) && has(x, y + 1) && has(x + 1, y + 1)) {
        return { kind: "square", cell: { x: x, y: y } };
      }
    }
    return null;
  }

  // Tiles hit by a bomb at `bomb`: the square around it, 3x3 (radius 1) or
  // 5x5 for a mega blast (radius 2).
  function blastArea(tiles, bomb, radius) {
    radius = radius || 1;
    return tiles.filter(function (t) {
      return Math.abs(t.x - bomb.x) <= radius && Math.abs(t.y - bomb.y) <= radius;
    });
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
        if (n && glues(n, t)) pairs.push([t, n]);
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
          return inside(size, nx, ny) && cells[nx][ny] && matches(color, cells[nx][ny]);
        });
        if (!touches) good.push({ x: x, y: y });
      }
    }

    var pool = good.length ? good : free;
    if (!pool.length) return null;
    return pool[Math.floor(random() * pool.length)];
  }

  // Two free neighboring cells for a pair of tiles with `colors` [a, b]
  // (one color: they glue into a domino; two colors: they just sit side by
  // side). Like single tiles, each avoids touching its own color while it
  // can. Returns [{ x, y, color }, { x, y, color }], or null if no two free
  // cells touch.
  function choosePair(size, tiles, colors, random) {
    random = random || Math.random;
    var cells = board(size, tiles);
    var touches = function (cell, other, color) {
      return NEIGHBORS.some(function (d) {
        var nx = cell.x + d.x, ny = cell.y + d.y;
        if (!inside(size, nx, ny) || (nx === other.x && ny === other.y)) return false;
        return cells[nx][ny] && matches(color, cells[nx][ny]);
      });
    };
    var orders = colors[0] === colors[1] ? [colors] : [colors, [colors[1], colors[0]]];
    var good = [];
    var any = [];

    for (var x = 0; x < size; x++) {
      for (var y = 0; y < size; y++) {
        if (cells[x][y]) continue;
        [{ x: x + 1, y: y }, { x: x, y: y + 1 }].forEach(function (b) {
          if (!inside(size, b.x, b.y) || cells[b.x][b.y]) return;
          var a = { x: x, y: y };
          orders.forEach(function (c) {
            var option = [{ x: a.x, y: a.y, color: c[0] }, { x: b.x, y: b.y, color: c[1] }];
            any.push(option);
            if (!touches(a, b, c[0]) && !touches(b, a, c[1])) good.push(option);
          });
        });
      }
    }

    var pool = good.length ? good : any;
    if (!pool.length) return null;
    return pool[Math.floor(random() * pool.length)];
  }

  // Cell for a special tile. A rainbow tile avoids cells where it would
  // complete a group right away; a bomb goes anywhere.
  function chooseSpecialCell(size, tiles, kind, minGroup, random) {
    random = random || Math.random;
    var cells = board(size, tiles);
    var free = [];
    var good = [];
    for (var x = 0; x < size; x++) {
      for (var y = 0; y < size; y++) {
        if (cells[x][y]) continue;
        free.push({ x: x, y: y });
        if (kind !== "rainbow" ||
            !findGroups(size, tiles.concat([{ id: -1, x: x, y: y, color: 0, kind: kind }]), minGroup).length) {
          good.push({ x: x, y: y });
        }
      }
    }
    var pool = good.length ? good : free;
    return pool.length ? pool[Math.floor(random() * pool.length)] : null;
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

  // What appears after the next move: usually one tile ([color]), sometimes
  // (with probability `pairs`) a pair of two tiles:
  //   "same"  - one color, they glue into a domino ([a, a]);
  //   "two"   - two different colors side by side ([a, b]);
  //   "mixed" - the second color is drawn on its own, so either can happen.
  // With `specials` ({ rainbow, bomb } chances), a special tile may come
  // instead: ["rainbow"] or ["bomb"].
  function nextSpawn(weights, pairs, random, kind, specials) {
    random = random || Math.random;
    if (specials) {
      var roll = random();
      if (roll < (specials.rainbow || 0)) return ["rainbow"];
      if (roll < (specials.rainbow || 0) + (specials.bomb || 0)) return ["bomb"];
    }
    var color = weightedColor(weights, random);
    if (!(pairs > 0 && random() < pairs)) return [color];
    if (kind === "two" && weights.filter(function (w) { return w > 0; }).length > 1) {
      var others = weights.map(function (w, i) { return i + 1 === color ? 0 : w; });
      return [color, weightedColor(others, random)];
    }
    if (kind === "mixed") return [color, weightedColor(weights, random)];
    return [color, color];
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
    pieces: pieces,
    moved: moved,
    findGroups: findGroups,
    findPairs: findPairs,
    groupPoints: groupPoints,
    comboMultiplier: comboMultiplier,
    chooseSpawn: chooseSpawn,
    chooseCell: chooseCell,
    choosePair: choosePair,
    chooseSpecialCell: chooseSpecialCell,
    blastArea: blastArea,
    findSquare: findSquare,
    findShape: findShape,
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
