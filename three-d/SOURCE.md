# 3D exercise view

The 3D moves, body and player come from [TalktoFit 3D Exercises](https://github.com/cihataykas/talktofit-3d-exercises) by Mustafa Cihat Aykaş (MIT), commit `f28f0b3bc43bdb826dd366a48aceba1b00261d20`. The benches (`equipment/gym-*`) come from [gym3d](https://github.com/devteamdrew/gym3d) by devteamdrew (MIT). The drawing is done by [three.js](https://threejs.org) 0.188.0 (MIT). All three license texts are in `LICENSES.txt` and have to stay with these files.

Only the moves that match exercises in the app are copied here, with one body, so the app doesn't depend on another website. The TalktoFit name and logo are not licensed; the name is only used here to give credit.

- `src/` is the player's source, unchanged.
- `player.js`, `moves.json`, `clips/`, `rigs/`, `equipment/`, `skins/` and `LICENSES.txt` are made by `build.mjs`.

## Add a move

1. Add a line to `MOVES_3D` in `index.html`.
2. Download the commit above, and in another folder run `npm install three@0.188.0 esbuild@0.28.2`.
3. Run `node three-d/build.mjs <download> <other folder>`.
4. Raise the number in `MOVES_CACHE` in `sw.js`.
