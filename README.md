# Clonez

A couch party game for 1 to 4 people. You are a whole crew of clones, and one stick moves all of them at once.
Cover the glowing plates before your friends do. A clone that is blocked stays put while the rest hop on, so every wall is a tool.

![Four crews on the board](docs/concept/hero.jpg)

## Play (Windows, Mac or Linux)

1. Download **`Clonez.html`** (on GitHub: open the file, then press the download button).
2. Double-click it. It opens in your browser. Chrome or Edge is best.
3. Choose **Learn to play** the first time. It takes about three minutes.

Nothing to install, and no internet needed. Plug in controllers before or during play and press a button to wake them up.

### Windows app

`Clonez.exe` is the same game in its own full-screen window. F11 switches between a window and full screen.

## Controls

| | Move | Clone | Shove |
|---|---|---|---|
| Keyboard, left half | W A S D | F or Space | G or E |
| Keyboard, right half | Arrow keys | . or Num 1 | / or Num 2 |
| Controller | Left stick or cross | A, RB or RT | X, B, LB or LT |

**Clone:** point to a side and press. Or hold the button, choose a side, and let go. **Pause:** Esc, or Start.

## What is in it

- **Cover the plates**, **Last crew standing** and **Copycat**, each in six arenas: Print Room, Mirror Hall, Echo Deck, Conveyor, Ice Tray, Crumble.
- **One big crew**: 24 co-op puzzles for two. One person steers left and right, the other up and down.
- Computer crews at three levels fill empty places. House rules change points, time, crew size and charging.

## Change the numbers

Every tunable number is in [`src/config.ts`](src/config.ts), with notes on why it has its value. Maps are drawn in [`src/sim/arenas.ts`](src/sim/arenas.ts), puzzles in [`src/sim/puzzles.ts`](src/sim/puzzles.ts).

With [Node.js](https://nodejs.org) 22 or newer:

```
npm install
npm run dev      # play while editing
npm test         # rules, puzzles and computer crews
npm run build    # makes a new Clonez.html
npm run exe      # makes release/Clonez.exe
npx tsx tools/tournament.ts   # hundreds of computer matches, to check balance
```

Built with TypeScript, three.js and Web Audio. Fonts: Bagel Fat One and Figtree (SIL Open Font License).
