[![Make the best turn-based tactics game](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600)
[![Rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/bigmaster959-new/tactics-game/rank.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600)
[![Reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/bigmaster959-new/tactics-game/reward.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600)

# Bannerfall Tactics

A tiny, fully original turn-based tactics game that runs in the browser.
Four heroes — a knight, an archer, a mage and a cleric — fight across three
hand-drawn chapters to reclaim their stolen banner from a warlord. Every
sprite is drawn with canvas paths and every sound is synthesized with
WebAudio: no images, no libraries, no network requests.

## How to play

- **Select a hero** to see movement range (blue tiles, priced by terrain)
  and enemies they can strike right now (red tiles).
- **Move, then act**: attack, use a skill, heal an ally, or wait. You can
  undo a move any time before acting. Clicking a foe once shows the combat
  forecast — damage, hit chance and the counterattack — clicking again (or
  the Attack button) commits.
- **Terrain matters**: pinewood gives +2 defence and makes you harder to
  hit, highland grants +10% hit and +1 range for shooters, rivers and ruins
  block movement entirely.
- **Skills** run on cooldowns: Banner Charge (+5 damage after a long move),
  Piercing Arrow (ignores defence), Ember Burst (area blast) and Dawn Mend
  (big heal).
- **Enemy phase**: raiders, spearmen, crossbows, hexers, brutes and finally
  the Warlord hunt your softest heroes — keep the cleric alive.
- Clear all three chapters for a final rating based on turns, kills and
  survivors. Lose a chapter and you can retry it on the spot.

## Controls

- Mouse / touch: click tiles, heroes, foes and buttons.
- Arrow keys move the cursor, Enter confirms, Esc cancels or undoes.
- `E` or Space ends the turn, Tab jumps to the next ready hero, `U` undoes
  a move, `R` restarts the campaign.
- Add `?seed=<number>` to the URL for a deterministic battle.

## Run locally

```sh
node serve.ts          # then open http://localhost:8080
node serve.ts --port 9000
```

Requires Node 22+ (standard library only, nothing to install). To build the
make.fun dossier locally:

```sh
mkdir -p /tmp/out && MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts
```

## Layout

- `game/index.html` — page shell; `game/src/main.js` — rules, AI, rendering
- `game/src/data.js` — classes, terrain and the three chapter maps
- `game/src/audio.js` — synthesized sound effects
- `main.ts` / `serve.ts` — dossier builder and local static server
- `screenshots/` — the four scenes listed in `shots.json`

## License

MIT — see [LICENSE](LICENSE).
