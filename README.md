# Tetra

**English** | [Русский](README.ru.md)

A color-matching puzzle. Slide the tiles, gather groups of one color to make them burst, and don't let the board fill up. Boards from 4×4 to 8×8. Plays in the browser, installs as an app and works offline.

**[Play](https://toliklunev.github.io/Tetra/)**

<img src="meta/gameplay.gif" alt="Tetra gameplay: tiles slide, glue together and burst, a combo multiplies the score" width="400">

## Rules

- Every move slides all tiles as far as they go in the chosen direction. Unlike 2048, tiles never combine.
- Neighboring tiles of one color stick together and move as one solid piece, whatever its shape.
- A big enough group of one color bursts: three tiles on boards up to 6×6, four tiles on 7×7 and 8×8. The line under the board shows the rule for the current board.
- A group of *n* tiles scores *n* × (*n* − 2) points: 3 for three tiles, 8 for four, 15 for five.
- **Combo.** Bursts on several moves in a row multiply the points: ×2 on the second move in a row, ×3 on the third, and so on. Every extra group burst by the same move adds one more to the multiplier.
- After every move a new tile appears in a random free cell. **Next** shows what comes in advance. About one move in ten brings a pair of tiles instead: by default two glued tiles of one color; the **Pairs** setting switches to two different colors side by side, or a mix of both.
- With **Specials** on, now and then a special tile comes instead: a **rainbow** tile, which counts as any color in a group, or a **bomb**, which blows up the 3×3 square around it when its counter runs out (it counts down on every move; a blast scores a point per tile and sets off other bombs it hits).
- A new tile never lands next to its own color while there is another free cell. If it has to and completes a group, the group bursts right away.
- The game ends when no tile can move.

### Board sizes

| Board | Colors | Group that bursts | A pair instead of one tile |
|---|---|---|---|
| 4×4 | 6 | 3 | 10% of moves |
| 5×5 | 6 | 3 | 10% of moves |
| 6×6 | 8 | 3 | 10% of moves |
| 7×7 | 7 | 4 | 10% of moves |
| 8×8 | 9 | 4 | 10% of moves |

Bigger boards have more colors or need bigger groups. With the same rules everywhere there is so much room on a big board that the game never ends. The numbers were tuned on simulated games, and all of them can be changed in `inicialization.json`.

## Controls

| Action | Keyboard | Mouse / touch |
|---|---|---|
| Slide tiles | arrow keys, `W` `A` `S` `D` or `H` `J` `K` `L` | swipe on the board, or drag it with the mouse |
| Undo a move | `Z` or `Backspace` | **Undo** |
| New game | `R` | **New game** |
| Board size | `4` … `8` | size switch above the board |
| Sound and vibration | `M` | **Sound** under the board |
| Symbols on tiles | | **Symbols** under the board |
| Rainbow tiles and bombs | | **Specials** under the board |

Under the board you can also pick the look and the feel: **Theme** (Soft, Flat, Round, Neon), **Motion** (Jelly: tiles squash and wobble when they stop; Smooth: no wobble; Bounce: tiles spring back off what stops them, and big bursts shake the board) and **Pairs** (what kind of pairs come).

During a game **New game** asks for confirmation; `Esc` or **Keep playing** closes the question.

You can undo as many moves in a row as you like, even after the game is over. Every board size keeps its own game and best score, saved in the browser (`localStorage`); the undo history lives in memory and resets when you reload the page.

**Symbols** puts a shape on every tile (circle, triangle, square and so on), one per color, for when colors are hard to tell apart. **Sound** turns short synthesized sounds on and off; on phones it also controls vibration.

## Install and play offline

In Chrome, Edge or on Android, press **Install app** under the board (or use the browser menu). On iPhone and iPad, open the game in Safari and choose Share → Add to Home Screen. After the first visit the game also works without internet; updates arrive on the next visit.

## Running locally

There is no build step: it's a static page in plain JavaScript. You can open `index.html` straight from disk, but then the browser won't let the page read `inicialization.json` and the game uses the defaults from `js/application.js`. To try your own settings, serve the folder with any local web server:

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000. Offline mode (the service worker) only runs over https or on localhost.

## Settings

Settings live in `inicialization.json`:

```json
{
	"size": 5,
	"colorsVariability": [5, 3, 2, 1.5, 1, 1, 1, 1, 1, 1],
	"boards": {
		"5": { "colors": 6, "group": 3, "pairs": 0.1 },
		"7": { "colors": 7, "group": 4, "pairs": 0.1 }
	},
	"specials": { "rainbow": 0.03, "bomb": 0.02, "bombTimer": 6 }
}
```

- `colorsVariability`: weights of up to 10 colors, in the order of the tile colors. A weight is the color's relative frequency: with the default, the first color comes five times as often as the sixth.
- `boards`: the board sizes offered in the size switch (from 3 to 10) and their rules:
  - `colors`: how many colors the board uses, taken from the start of `colorsVariability`;
  - `group`: the smallest group that bursts;
  - `pairs`: the chance (from 0 to 1) that a pair of tiles comes after a move instead of one tile.
- `specials`: the chances of a rainbow tile and of a bomb instead of an ordinary tile (when Specials is on), and how many moves a bomb waits before it blows up.
- `size`: the board a new player starts with.

## Styles

Styles are written in `style/main.scss`, and `style/main.css` is compiled from it with [Sass](https://sass-lang.com/). Tile colors are the `$tile-colors` list at the top of the file, `$tile-symbols` holds their shapes, and the themes are the `.theme-*` blocks.

```sh
npx sass --no-source-map style/main.scss style/main.css
```

## Code layout

| File | What it does |
|---|---|
| `js/application.js` | loads the settings, starts the game, wires up the Sound and Symbols switches and offline mode |
| `js/game_logic.js` | the rules as plain functions: sliding glued pieces, finding groups (rainbow tiles included), bomb blasts, scoring and combos, picking what comes next and where it lands, detecting the end of the game; no DOM, so it also runs in Node |
| `js/game_manager.js` | the game state: moves, Next, undo history, board sizes, best score, the New game question |
| `js/html_actuator.js` | draws the board and runs the animations (the three Motion styles live here) |
| `js/keyboard_input_manager.js` | keyboard, swipes and buttons |
| `js/sound_manager.js` | sounds (synthesized with Web Audio, no files) and vibration |
| `js/local_storage_manager.js` | saves the board size, the settings and, per size, the current game and the best score |
| `sw.js` | the service worker for offline play; its `FILES` list must include every file the game loads |
| `manifest.webmanifest`, `meta/icon*` | what the installed app is called and how its icon looks |

## Credits and license

Tetra grew out of the code of [2048](https://github.com/gabrielecirulli/2048) by Gabriele Cirulli, but the gameplay is its own: colors instead of numbers, and bursting groups instead of merging tiles.

Released under the MIT License, see [LICENSE.txt](LICENSE.txt).
