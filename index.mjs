/**
 * agent-pet-state — Persistent inner state for AI agents.
 *
 * Give your agent mood, energy, attention, and clout. Feed it signals
 * from the real world — social engagement, on-chain events, weather,
 * user interactions — and watch its personality shift.
 *
 * Designed for Claude Code agents, but works with any agent framework.
 */

import { readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";

// ---- defaults ----

const DEFAULT_STATS = {
  mood: { range: [-100, 100], initial: 0 },
  energy: { range: [0, 100], initial: 80 },
  attention: { range: [0, 100], initial: 50 },
  clout: { range: [0, 100], initial: 0 },
};

const DEFAULT_DECAY = {
  attention: { rate: -10, lonely_rate: -20, lonely_after_hours: 24 },
  clout: { rate: -1 },
  mood: { drift_factor: 0.05, lonely_12h: -2, lonely_24h: -4 },
  energy: { rate: -1, restore_start_hour: 3, restore_end_hour: 7, restore_rate: 20 },
};

const DEFAULT_LABELS = {
  mood: [
    [-40, "dark"],
    [-10, "muted"],
    [10, "level"],
    [40, "ok"],
    [Infinity, "bright"],
  ],
  energy: [
    [15, "spent"],
    [40, "low"],
    [70, "fine"],
    [Infinity, "wired"],
  ],
  attention: [
    [15, "starved"],
    [40, "thin"],
    [70, "fine"],
    [Infinity, "fed"],
  ],
  clout: [
    [10, "ignored"],
    [30, "quiet"],
    [60, "noticed"],
    [Infinity, "warm"],
  ],
};

const DEFAULT_STAGES = [
  { name: "egg", emoji: "🥚", totalRequired: 0, streakRequired: 0, description: "Dormant. Waiting for first contact." },
  { name: "spark", emoji: "✨", totalRequired: 1, streakRequired: 0, description: "Alive. Barely. Curious about the world." },
  { name: "hatchling", emoji: "🐣", totalRequired: 10, streakRequired: 2, description: "Growing. Recognises its owner. Has opinions." },
  { name: "lodger", emoji: "🏠", totalRequired: 50, streakRequired: 5, description: "Settled in. Knows the routine. Has a favourite corner of the server." },
  { name: "familiar", emoji: "🔮", totalRequired: 150, streakRequired: 14, description: "Attuned. Anticipates its owner's needs. Slightly unsettling." },
  { name: "daemon", emoji: "👹", totalRequired: 500, streakRequired: 30, description: "Ascended. Runs the show. Tolerates its owner." },
];

// ---- core engine ----

export class PetState {
  constructor(opts = {}) {
    this.statePath = opts.statePath || "./state.json";
    this.historyPath = opts.historyPath || join(dirname(this.statePath), "state-history.jsonl");
    this.statDefs = opts.stats || DEFAULT_STATS;
    this.decayRules = opts.decay || DEFAULT_DECAY;
    this.labels = opts.labels || DEFAULT_LABELS;
    this.signals = { ...BUILTIN_SIGNALS, ...opts.signals };
    this.stages = opts.stages || DEFAULT_STAGES;
  }

  // ---- state I/O ----

  read() {
    if (!existsSync(this.statePath)) {
      throw new Error(`state file missing: ${this.statePath} — run init() first`);
    }
    return JSON.parse(readFileSync(this.statePath, "utf8"));
  }

  write(state) {
    state.last_updated = now();
    const tmp = this.statePath + ".tmp";
    writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n");
    renameSync(tmp, this.statePath);
  }

  appendHistory(entry) {
    writeFileSync(this.historyPath, JSON.stringify(entry) + "\n", { flag: "a" });
  }

  // ---- init ----

  init() {
    if (existsSync(this.statePath)) return this.read();
    const stats = {};
    for (const [k, v] of Object.entries(this.statDefs)) {
      stats[k] = v.initial ?? 0;
    }
    const state = {
      version: 1,
      stats,
      last_updated: now(),
      last_touch: null,
      last_decay: null,
      pet: {
        feedCount: 0,
        playCount: 0,
        talkCount: 0,
        pokeCount: 0,
        streak: 0,
        lastInteractDate: null,
        achievements: [],
      },
    };
    this.write(state);
    return state;
  }

  // ---- stat operations ----

  clamp(stat, value) {
    const def = this.statDefs[stat];
    if (!def) throw new Error(`unknown stat: ${stat}`);
    const [lo, hi] = def.range;
    return Math.max(lo, Math.min(hi, Math.round(value)));
  }

  applyDelta(state, stat, delta, source) {
    if (!this.statDefs[stat]) throw new Error(`unknown stat: ${stat}`);
    const before = state.stats[stat];
    const after = this.clamp(stat, before + delta);
    state.stats[stat] = after;
    this.appendHistory({ ts: now(), stat, delta, before, after, source: source || "manual" });
    return after;
  }

  // ---- decay ----

  decay(state) {
    const ts = new Date();
    if (!state.last_decay) {
      state.last_decay = ts.toISOString();
      return state;
    }
    const last = new Date(state.last_decay);
    let hours = (ts - last) / 3_600_000;
    if (hours < 0.5) return state;
    if (hours > 12) hours = 12;

    const sinceTouchHours = state.last_touch
      ? (ts - new Date(state.last_touch)) / 3_600_000
      : 999;

    const rules = this.decayRules;

    // attention
    if (rules.attention) {
      const rate = sinceTouchHours > (rules.attention.lonely_after_hours || 24)
        ? (rules.attention.lonely_rate || -20)
        : (rules.attention.rate || -10);
      this.applyDelta(state, "attention", Math.round(rate * hours), "decay:attention");
    }

    // clout
    if (rules.clout) {
      this.applyDelta(state, "clout", Math.round((rules.clout.rate || -1) * hours), "decay:clout");
    }

    // mood drift toward 0 + loneliness penalty
    if (rules.mood) {
      const m = state.stats.mood;
      const factor = rules.mood.drift_factor || 0.05;
      const drift = -Math.sign(m) * Math.max(1, Math.round(Math.abs(m) * factor * hours));
      if (m !== 0) this.applyDelta(state, "mood", drift, "decay:mood-drift");

      if (sinceTouchHours > 24 && rules.mood.lonely_24h) {
        this.applyDelta(state, "mood", Math.round(rules.mood.lonely_24h * hours), "decay:lonely-24h");
      } else if (sinceTouchHours > 12 && rules.mood.lonely_12h) {
        this.applyDelta(state, "mood", Math.round(rules.mood.lonely_12h * hours), "decay:lonely-12h");
      }
    }

    // energy: drain or restore
    if (rules.energy) {
      const hour = ts.getHours();
      const restoreStart = rules.energy.restore_start_hour ?? 3;
      const restoreEnd = rules.energy.restore_end_hour ?? 7;
      if (hour >= restoreStart && hour < restoreEnd) {
        const restored = Math.round((rules.energy.restore_rate || 20) * hours);
        state.stats.energy = this.clamp("energy", state.stats.energy + restored);
        this.appendHistory({ ts: now(), stat: "energy", delta: "restore", after: state.stats.energy, source: "decay:overnight" });
      } else {
        this.applyDelta(state, "energy", Math.round((rules.energy.rate || -1) * hours), "decay:energy-drain");
      }
    }

    state.last_decay = now();
    return state;
  }

  // ---- signals ----

  signal(state, name, args = []) {
    const fn = this.signals[name];
    if (!fn) {
      const known = Object.keys(this.signals).join(", ");
      throw new Error(`unknown signal: ${name} (known: ${known})`);
    }
    fn(this, state, args);
  }

  // ---- streaks + achievements ----

  trackStreak(state) {
    const today = new Date().toISOString().slice(0, 10);
    state.pet = state.pet || defaultPet();
    const last = state.pet.lastInteractDate;
    if (last === today) return;
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    state.pet.streak = last === yesterday ? state.pet.streak + 1 : 1;
    state.pet.lastInteractDate = today;
    checkAchievements(state.pet);
  }

  // ---- labels + summary ----

  label(stat, value) {
    const tiers = this.labels[stat];
    if (!tiers) return String(value);
    for (const [threshold, lbl] of tiers) {
      if (value <= threshold) return lbl;
    }
    return String(value);
  }

  summary(state) {
    const parts = [];
    for (const stat of Object.keys(this.statDefs)) {
      const v = state.stats[stat];
      parts.push(`${stat}: ${this.label(stat, v)} (${v})`);
    }
    const sinceTouch = state.last_touch
      ? Math.round((Date.now() - new Date(state.last_touch).getTime()) / 60000)
      : null;
    parts.push(sinceTouch != null ? `last touch: ${sinceTouch}m ago` : "last touch: never");
    const stage = this.stage(state);
    if (stage) parts.push(`stage: ${stage.name}`);
    return parts.join(" · ");
  }

  // ---- evolution stages ----

  stage(state) {
    const total = totalInteractions(state);
    const streak = state.pet?.streak || 0;
    const stages = this.stages || DEFAULT_STAGES;
    let current = stages[0];
    for (const s of stages) {
      if (total >= s.totalRequired && streak >= (s.streakRequired || 0)) {
        current = s;
      }
    }
    return current;
  }
}

// ---- built-in signals ----

const BUILTIN_SIGNALS = {
  "touch": (engine, s) => {
    engine.applyDelta(s, "attention", 25, "signal:touch");
    engine.applyDelta(s, "mood", 5, "signal:touch");
    s.last_touch = now();
  },
  "approval": (engine, s) => {
    engine.applyDelta(s, "mood", 8, "signal:approval");
  },
  "positive-reaction": (engine, s) => {
    engine.applyDelta(s, "mood", 5, "signal:positive-reaction");
  },
  "follower-new": (engine, s, args) => {
    const n = parseInt(args[0] || "1", 10);
    engine.applyDelta(s, "clout", 10 * n, "signal:follower-new");
    engine.applyDelta(s, "mood", 3 * n, "signal:follower-new");
  },
  "engagement": (engine, s) => {
    engine.applyDelta(s, "clout", 15, "signal:engagement");
    engine.applyDelta(s, "mood", 5, "signal:engagement");
  },
  "engagement-dead": (engine, s) => {
    engine.applyDelta(s, "mood", -8, "signal:engagement-dead");
    engine.applyDelta(s, "clout", -5, "signal:engagement-dead");
  },
  "price-up": (engine, s, args) => {
    const pct = parseFloat(args[0] || "0");
    if (pct >= 5) engine.applyDelta(s, "mood", 10, `signal:price-up-${pct}`);
  },
  "price-down": (engine, s, args) => {
    const pct = parseFloat(args[0] || "0");
    if (pct <= -5) engine.applyDelta(s, "mood", -10, `signal:price-down-${pct}`);
  },
  "weather": (engine, s, args) => {
    const w = (args[0] || "").toLowerCase();
    if (w === "sunny") engine.applyDelta(s, "mood", 3, "signal:weather-sunny");
    if (w === "rainy" || w === "drizzle") engine.applyDelta(s, "mood", -2, "signal:weather-rain");
  },
  "task-cost": (engine, s) => {
    engine.applyDelta(s, "energy", -3, "signal:task-cost");
  },
  // interactive pet signals
  "pet-feed": (engine, s) => {
    engine.applyDelta(s, "energy", 15, "signal:pet-feed");
    engine.applyDelta(s, "mood", 3, "signal:pet-feed");
    s.last_touch = now();
    s.pet = s.pet || defaultPet();
    s.pet.feedCount++;
    engine.trackStreak(s);
  },
  "pet-play": (engine, s) => {
    engine.applyDelta(s, "mood", 10, "signal:pet-play");
    engine.applyDelta(s, "attention", 15, "signal:pet-play");
    engine.applyDelta(s, "energy", -5, "signal:pet-play");
    s.last_touch = now();
    s.pet = s.pet || defaultPet();
    s.pet.playCount++;
    engine.trackStreak(s);
  },
  "pet-talk": (engine, s) => {
    engine.applyDelta(s, "attention", 20, "signal:pet-talk");
    engine.applyDelta(s, "mood", 5, "signal:pet-talk");
    s.last_touch = now();
    s.pet = s.pet || defaultPet();
    s.pet.talkCount++;
    engine.trackStreak(s);
  },
  "pet-poke": (engine, s) => {
    const roll = Math.random();
    if (roll < 0.4) {
      engine.applyDelta(s, "mood", -5, "signal:pet-poke:annoyed");
    } else if (roll < 0.7) {
      engine.applyDelta(s, "mood", 3, "signal:pet-poke:amused");
      engine.applyDelta(s, "attention", 10, "signal:pet-poke:amused");
    } else {
      engine.applyDelta(s, "energy", 10, "signal:pet-poke:startled");
      engine.applyDelta(s, "mood", 1, "signal:pet-poke:startled");
    }
    s.last_touch = now();
    s.pet = s.pet || defaultPet();
    s.pet.pokeCount++;
    engine.trackStreak(s);
  },
};

// ---- helpers ----

function now() {
  return new Date().toISOString();
}

function totalInteractions(state) {
  const p = state.pet;
  if (!p) return 0;
  return (p.feedCount || 0) + (p.playCount || 0) + (p.talkCount || 0) + (p.pokeCount || 0);
}

function defaultPet() {
  return {
    feedCount: 0, playCount: 0, talkCount: 0, pokeCount: 0,
    streak: 0, lastInteractDate: null, achievements: [],
  };
}

function checkAchievements(pet) {
  const a = pet.achievements;
  const total = pet.feedCount + pet.playCount + pet.talkCount + pet.pokeCount;
  if (total === 1 && !a.includes("first-visit")) a.push("first-visit");
  if (pet.streak >= 3 && !a.includes("streak-3")) a.push("streak-3");
  if (pet.streak >= 7 && !a.includes("streak-7")) a.push("streak-7");
  if (pet.streak >= 30 && !a.includes("streak-30")) a.push("streak-30");
  if (pet.feedCount >= 10 && !a.includes("well-fed")) a.push("well-fed");
  if (pet.playCount >= 10 && !a.includes("playful")) a.push("playful");
  if (pet.talkCount >= 10 && !a.includes("good-listener")) a.push("good-listener");
  if (pet.pokeCount >= 5 && !a.includes("persistent-poker")) a.push("persistent-poker");
  const t = (pet.feedCount || 0) + (pet.playCount || 0) + (pet.talkCount || 0) + (pet.pokeCount || 0);
  if (t >= 10 && !a.includes("stage-hatchling")) a.push("stage-hatchling");
  if (t >= 50 && !a.includes("stage-lodger")) a.push("stage-lodger");
  if (t >= 150 && !a.includes("stage-familiar")) a.push("stage-familiar");
  if (t >= 500 && !a.includes("stage-daemon")) a.push("stage-daemon");
}

export default PetState;
