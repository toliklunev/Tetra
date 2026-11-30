# Tetra

**English** | [Русский](README.ru.md)

A color-matching puzzle. Slide the tiles, line up three of the same color to clear them, and don't let the board fill up. Boards from 4×4 to 8×8.

**[Play](https://toliklunev.github.io/Tetra/)**

<img src="meta/screenshot.png" alt="Tetra game board" width="360">

## Rules

- Every move slides all tiles as far as they go in the chosen direction. Unlike 2048, tiles never combine.
- Neighboring tiles of the same color stick together: when you slide, the group moves as one and doesn't split apart.
- When a tile touches two or more tiles of its own color, the whole group bursts. The simplest shapes are three in a row or an L-corner.
- A group of *n* tiles scores *n* × (*n* − 2) points: 3 for three tiles, 8 for four, 15 for five. Several groups in one move all count.
- After every move a new tile appears in a random empty cell. It never appears next to a tile of its own color.
- Some colors show up more often than others.
- The game ends when no tile can move. Usually that means the board is full, but glued tiles can also lock each other in place while a cell is still free.

## Controls

| Action | Keyboard | Mouse / touch |
|---|---|---|
| Slide tiles | arrow keys, `W` `A` `S` `D` or `H` `J` `K` `L` | swipe on the board, or drag it with the mouse |
| Undo a move | `Z` or `Backspace` | **Undo** button |
| New game | `R` | **New game** button |
| Board size | `4` … `8` | size switch above the board |

During a game, **New game** asks for a second press, so a stray key or tap doesn't throw the game away.

You can undo as many moves in a row as you like, even after the game is over. Every board size keeps its own game and best score, saved in the browser (`localStorage`); the undo history lives in memory and resets when you reload the page.

## Running locally

There is no build step: it's a static page in plain JavaScript. You can open `index.html` straight from disk, but then the browser won't let the page read `inicialization.json` and the game uses the defaults from `js/application.js`. To try your own settings, serve the folder with any local web server:

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Settings

Settings live in `inicialization.json`:

- `colorsVariability` sets the color weights. The number of entries is the number of colors in play (up to 10), and each value is that color's relative frequency. The default `[5, 3, 2, 1.5, 1, 1]` means six colors, with the first one five times as common as the last.
- `sizes` lists the board sizes offered in the size switch, from 3 to 10. Default: `[4, 5, 6, 7, 8]`.
- `size` is the board size a new player starts with. Default: `5`.

## Styles

Styles are written in `style/main.scss`, and `style/main.css` is compiled from it with [Sass](https://sass-lang.com/). Tile colors are the `$tile-colors` list at the top of the file.

```sh
npx sass --no-source-map style/main.scss style/main.css
```

## Code layout

| File | What it does |
|---|---|
| `js/application.js` | loads the settings and starts the game |
| `js/game_logic.js` | the rules as plain functions: sliding with glued tiles, finding groups, scoring, picking where a new tile appears, detecting the end of the game; no DOM, so it also runs in Node |
| `js/game_manager.js` | the game state: moves, undo history, board sizes, best score |
| `js/html_actuator.js` | draws the board and runs the animations |
| `js/keyboard_input_manager.js` | keyboard, swipes and buttons |
| `js/local_storage_manager.js` | saves the board size and, per size, the current game and the best score |

## Credits and license

Tetra grew out of the code of [2048](https://github.com/gabrielecirulli/2048) by Gabriele Cirulli, but the gameplay is its own: colors instead of numbers, and clearing groups instead of merging tiles.

Released under the MIT License, see [LICENSE.txt](LICENSE.txt).
