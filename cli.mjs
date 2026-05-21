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
    case "status": {
      const s = engine.read();
      console.log(engine.status(s));
      break;
    }
    case "give": {
      const [itemName] = args;
      if (!itemName) {
        console.error("usage: pet-state give <item>");
        console.error("items: " + Object.keys(engine.items).join(", "));
        process.exit(1);
      }
      const s = engine.read();
      const item = engine.give(s, itemName);
      engine.write(s);
      console.log(`${item.emoji} gave ${itemName} — ${item.description}`);
      console.log(engine.summary(s));
      break;
    }
    case "items": {
      console.log("Available items:");
      for (const [name, item] of Object.entries(engine.items)) {
        const fx = Object.entries(item.effects).map(([k, v]) => `${k} ${v > 0 ? "+" : ""}${v}`).join(", ");
        console.log(`  ${item.emoji} ${name.padEnd(16)} ${fx.padEnd(30)} ${item.description}`);
      }
      break;
    }
    case "card": {
      const s = engine.read();
      const format = args.includes("--json") ? "json" : "markdown";
      console.log(engine.card(s, format));
      break;
    }
    case "stage": {
      const s = engine.read();
      const stg = engine.stage(s);
      const total = (s.pet?.feedCount || 0) + (s.pet?.playCount || 0) + (s.pet?.talkCount || 0) + (s.pet?.pokeCount || 0);
      const streak = s.pet?.streak || 0;
      const achievements = s.pet?.achievements || [];
      console.log(`${stg.emoji} ${stg.name} — ${stg.description}`);
      console.log(`interactions: ${total} · streak: ${streak} days · achievements: ${achievements.length}`);
      if (achievements.length > 0) console.log(`  ${achievements.join(", ")}`);
      const stages = engine.stages;
      const idx = stages.indexOf(stg);
      if (idx < stages.length - 1) {
        const next = stages[idx + 1];
        const needTotal = Math.max(0, next.totalRequired - total);
        const needStreak = Math.max(0, (next.streakRequired || 0) - streak);
        console.log(`next: ${next.emoji} ${next.name} — need ${needTotal} more interactions${needStreak > 0 ? `, ${needStreak} more streak days` : ""}`);
      } else {
        console.log("max stage reached");
      }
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
  pet-state status                  Full visual display (ASCII art + stats + stage)
  pet-state summary                 One-line status
  pet-state stage                   Evolution stage + progress to next
  pet-state get [stat]              Read state (full JSON or single stat)
  pet-state set <stat> <value>      Set a stat directly
  pet-state update <stat> <delta>   Adjust a stat by delta (+/-)
  pet-state touch                   Mark a user interaction
  pet-state give <item>             Give an item (coffee, pizza, star, etc.)
  pet-state items                   List available items
  pet-state card [--json]           Export shareable card (markdown or JSON)
  pet-state decay                   Run hourly decay (add to cron)
  pet-state signal <name> [args]    Fire a named signal
  pet-state signals                 List available signals

Environment:
  PET_STATE_FILE    Path to state.json (default: ./state.json)

Examples:
  pet-state init
  pet-state signal touch
  pet-state give coffee
  pet-state give star
  pet-state status
  pet-state card --json
`);
    }
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
