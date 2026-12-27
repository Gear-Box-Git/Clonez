# Clonez

A couch party game for 1 to 4 people. You are a whole crew of clones, and one stick moves all of them at once.
Cover the glowing plates before your friends do. A clone that is blocked stays put while the rest hop on, so every wall is a tool.

![Four crews on the board](docs/concept/hero.jpg)

## Play (Windows, Mac or Linux)

1. Download **`Clonez.zip`** (or `Clonez.exe` for Windows) from [Releases](https://github.com/Gear-Box-Git/Clonez/releases/latest), and unzip it to get `Clonez.html`.
2. Double-click `Clonez.html`. It opens in your browser. Chrome or Edge is best.
3. Choose **Learn to play** the first time. It takes about three minutes.

Nothing to install, and no internet needed for playing on one screen. Plug in controllers before or during play and press a button to wake them up.

### Play with friends on other computers

Choose **Play online**. Everyone needs the same version of Clonez. Up to four players, spread over the computers in any way (two on one sofa, two far away). Computers fill the empty places.

- **Over the internet:** one person chooses **Open a game** and reads out the 6-letter code. The others type it in and choose **Join**. Works from `Clonez.html` and `Clonez.exe`, with no account and nothing to set up.
- **On the same network, also without internet:** open a game in `Clonez.exe`. Other copies of `Clonez.exe` list it by themselves. Friends without the game can open the address shown (such as `http://192.168.1.5:5210`) in a browser. Windows asks once whether Clonez may use the network: choose **Allow**. Controllers may not work in a browser opened this way, but keyboards do.

The person who opened the game chooses the arena and mode, and the game ends when they close it. If somebody drops out, a computer takes over, and they get their crew back when they return. Online there is no pause. **One big crew** and **Learn to play** are for one screen only.

If a code is found but the line fails, one of the two networks (some offices, schools and mobile providers) allows no direct connection. Try another network, or add a TURN server under `ice` in [`src/config.ts`](src/config.ts).

How it finds friends: three free public servers pass on one short encrypted hello, and after that the computers talk to each other directly. So players in one game can see each other's internet address, as with most games of this kind.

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
npx tsx tools/online.ts        # plays online between three browsers on this machine
npx tsx tools/tournament.ts   # hundreds of computer matches, to check balance
```

GitHub also builds `Clonez.exe` and `Clonez.zip` on Windows for every change (open a run under **Actions**, then **Artifacts**). A new version number in `package.json` becomes a release once it is on `main`.

Built with TypeScript, three.js and Web Audio. Fonts: Bagel Fat One and Figtree (SIL Open Font License).
