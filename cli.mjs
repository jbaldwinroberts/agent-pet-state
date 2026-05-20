#!/usr/bin/env node
/**
 * pet-state CLI — manage your agent's inner state from the command line.
 *
 * Usage:
 *   pet-state init                          # create state file
 *   pet-state get [stat]                    # read state (or specific stat)
 *   pet-state set <stat> <value>            # set a stat directly
 *   pet-state update <stat> <delta>         # adjust by delta
 *   pet-state touch                         # mark user interaction
 *   pet-state decay                         # run hourly decay (cron this)
 *   pet-state summary                       # human-readable one-liner
 *   pet-state signal <name> [args...]       # fire a named signal
 *   pet-state signals                       # list available signals
 *
 * Environment:
 *   PET_STATE_FILE — path to state.json (default: ./state.json)
 */

import PetState from "./index.mjs";

const statePath = process.env.PET_STATE_FILE || "./state.json";
const engine = new PetState({ statePath });

const cmd = process.argv[2];
const args = process.argv.slice(3);

try {
  switch (cmd) {
    case "init": {
      const s = engine.init();
      console.log(`initialised at ${statePath}`);
      console.log(engine.summary(s));
      break;
    }
    case "get": {
      const s = engine.read();
      if (args[0]) {
        const v = s.stats[args[0]];
        if (v == null) {
          console.error(`unknown stat: ${args[0]}`);
          process.exit(1);
        }
        console.log(v);
      } else {
        console.log(JSON.stringify(s, null, 2));
      }
      break;
    }
    case "set": {
      const [stat, value] = args;
      const s = engine.read();
      const v = parseInt(value, 10);
      if (Number.isNaN(v)) {
        console.error(`bad value: ${value}`);
        process.exit(1);
      }
      const before = s.stats[stat];
      s.stats[stat] = engine.clamp(stat, v);
      engine.appendHistory({ ts: new Date().toISOString(), stat, before, after: s.stats[stat], source: "manual:set" });
      engine.write(s);
      console.log(s.stats[stat]);
      break;
    }
    case "update": {
      const [stat, delta] = args;
      const s = engine.read();
      const after = engine.applyDelta(s, stat, parseInt(delta, 10), "manual:update");
      engine.write(s);
      console.log(after);
      break;
    }
    case "touch": {
      const s = engine.read();
      engine.signal(s, "touch");
      engine.write(s);
      console.log(engine.summary(s));
      break;
    }
    case "decay": {
      const s = engine.read();
      engine.decay(s);
      engine.write(s);
      console.log(engine.summary(s));
      break;
    }
    case "summary": {
      console.log(engine.summary(engine.read()));
      break;
    }
    case "signal": {
      const [name, ...rest] = args;
      const s = engine.read();
      engine.signal(s, name, rest);
      engine.write(s);
      console.log(engine.summary(s));
      break;
    }
    case "signals": {
      const s = new PetState();
      console.log("Available signals:");
      for (const name of Object.keys(s.signals).sort()) {
        console.log(`  ${name}`);
      }
      break;
    }
    default: {
      console.log(`agent-pet-state — persistent inner state for AI agents

Usage:
  pet-state init                    Create state file
  pet-state get [stat]              Read state (full JSON or single stat)
  pet-state set <stat> <value>      Set a stat directly
  pet-state update <stat> <delta>   Adjust a stat by delta (+/-)
  pet-state touch                   Mark a user interaction
  pet-state decay                   Run hourly decay (add to cron)
  pet-state summary                 One-line status
  pet-state signal <name> [args]    Fire a named signal
  pet-state signals                 List available signals

Environment:
  PET_STATE_FILE    Path to state.json (default: ./state.json)

Signals:
  touch, approval, positive-reaction, follower-new <n>,
  engagement, engagement-dead, price-up <pct>, price-down <pct>,
  weather <sunny|rainy>, task-cost,
  pet-feed, pet-play, pet-talk, pet-poke

Examples:
  pet-state init
  pet-state signal touch
  pet-state signal pet-feed
  pet-state signal weather sunny
  pet-state summary
  # → mood: ok (14) · energy: fine (60) · attention: thin (22) · clout: quiet (30) · last touch: 2m ago
`);
    }
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
