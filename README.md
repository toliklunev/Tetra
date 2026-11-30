# Tetra

**English** | [Русский](README.ru.md)

A color-matching puzzle on a 5×5 board. Slide the tiles, line up three of the same color to clear them, and don't let the board fill up.

**[Play](https://toliklunev.github.io/Tetra/)**

<img src="meta/screenshot.png" alt="Tetra game board" width="360">

## Rules

- Every move slides all tiles as far as they go in the chosen direction. Unlike 2048, tiles never combine.
- Neighboring tiles of the same color stick together: when you slide, the group moves as one and doesn't split apart.
- When a tile touches two or more tiles of its own color, the whole group disappears and scores points. The simplest shapes are three in a row or an L-corner. Bigger groups score more.
- After every move a new tile appears in a random empty cell. It never appears next to a tile of its own color.
- Some colors show up more often than others.
- The game ends when there are no empty cells left.

## Controls

| Action | Keyboard | Mouse / touch |
|---|---|---|
| Slide tiles | arrow keys, `W` `A` `S` `D` or `H` `J` `K` `L` | swipe on the board |
| Undo a move | `Z` | **Back** button |
| New game | `R` | **New Game** button |

You can undo as many moves in a row as you like, even after the game is over. The current game and your best score are saved in the browser (`localStorage`); the undo history resets when you reload the page.

## Running locally

There is no build step: it's a static page in plain JavaScript. The game loads its settings from `inicialization.json` with an HTTP request, so it won't start from a local file (`file://`). Any local web server will do:

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Settings

Settings live in `inicialization.json`:

- `colorsVariability` sets the color weights. The number of entries is the number of colors in play (the stylesheet has styles for up to 10 colors), and each value is that color's relative frequency. The default `[5, 3, 2, 1.5, 1, 1]` means six colors, with the first one five times as common as the last.
- `size` sets the board size. If you change it, also update `$grid-row-cells` in `style/main.scss` (it appears twice) and the number of cells in `index.html`, then rebuild the styles.

## Styles

Styles are written in `style/main.scss` and `style/helpers.scss`; `style/main.css` is compiled from them with [Sass](https://sass-lang.com/):

```sh
npx sass --no-source-map style/main.scss style/main.css
```

## Code layout

| File | What it does |
|---|---|
| `js/application.js` | loads the settings and starts the game |
| `js/game_manager.js` | game rules: sliding, same-color tiles sticking together, clearing groups, scoring, undo |
| `js/grid.js`, `js/tile.js` | the board and the tiles |
| `js/html_actuator.js` | renders the board and the score |
| `js/keyboard_input_manager.js` | keyboard, swipes and buttons |
| `js/local_storage_manager.js` | saves the current game and the best score |

## Credits and license

Tetra grew out of the code of [2048](https://github.com/gabrielecirulli/2048) by Gabriele Cirulli, but the gameplay is its own: colors instead of numbers, and clearing groups instead of merging tiles.

Released under the MIT License, see [LICENSE.txt](LICENSE.txt).
