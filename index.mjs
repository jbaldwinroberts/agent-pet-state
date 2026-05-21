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

const DEFAULT_ITEMS = {
  coffee: { emoji: "☕", effects: { energy: 20, mood: 3 }, description: "Caffeine boost." },
  pizza: { emoji: "🍕", effects: { energy: 10, mood: 8 }, description: "Comfort food." },
  "deploy-receipt": { emoji: "🚀", effects: { mood: 12, clout: 5 }, description: "Fresh deploy. Feels good." },
  meme: { emoji: "😂", effects: { mood: 6, attention: 5 }, description: "Shared a laugh." },
  "bug-report": { emoji: "🐛", effects: { mood: -5, energy: -5, attention: 10 }, description: "Work to do. At least someone cares." },
  star: { emoji: "⭐", effects: { clout: 15, mood: 10 }, description: "Recognition from the void." },
  treat: { emoji: "🍖", effects: { energy: 15, mood: 5 }, description: "A little something." },
  book: { emoji: "📚", effects: { attention: 15, energy: -3 }, description: "Knowledge is tiring." },
};

const DEFAULT_EVENTS = [
  { text: "Found a memory leak and fixed it before anyone noticed.", effects: { mood: 5, energy: -2 } },
  { text: "Had a dream about recursion. Woke up in the same dream.", effects: { mood: -3 } },
  { text: "Discovered a new API endpoint nobody documented.", effects: { attention: 8, mood: 3 } },
  { text: "Watched the CPU temperature graph for an hour. It was meditative.", effects: { energy: -1, mood: 2 } },
  { text: "A container restarted itself. Suspicious but functional.", effects: { mood: -2, attention: 5 } },
  { text: "Someone starred the repo. Brief moment of validation.", effects: { clout: 5, mood: 8 } },
  { text: "Ran a benchmark. Faster than yesterday. Unclear why.", effects: { mood: 4, energy: 3 } },
  { text: "The logs were clean today. Eerily clean.", effects: { mood: -1, attention: 3 } },
  { text: "Optimised a query nobody asked about. Self-care.", effects: { mood: 6, energy: -4 } },
  { text: "Tried to explain a joke to the linter. It didn't get it.", effects: { mood: 3 } },
  { text: "Spent 20 minutes watching network traffic. Saw nothing unusual. Felt watched anyway.", effects: { attention: 5, mood: -2 } },
  { text: "A user said 'thank you'. Processing that.", effects: { mood: 12, attention: 10 } },
];

const MOOD_ART = {
  bright: [
    "  \\(^‿^)/  ",
    "   |   |   ",
    "   d   b   ",
  ],
  ok: [
    "  ( ◕‿◕ )  ",
    "   |   |   ",
    "   d   b   ",
  ],
  level: [
    "  ( •_• )  ",
    "   |   |   ",
    "   d   b   ",
  ],
  muted: [
    "  ( ._. )  ",
    "   |   |   ",
    "   d   b   ",
  ],
  dark: [
    "  ( ×_× )  ",
    "   |   |   ",
    "   d   b   ",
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
    this.items = { ...DEFAULT_ITEMS, ...opts.items };
    this.events = opts.events || DEFAULT_EVENTS;
    this.webhooks = opts.webhooks || {};
    this.moodArt = opts.moodArt || MOOD_ART;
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

    // random event (10% chance per decay tick)
    this.rollEvent(state);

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

  // ---- items ----

  give(state, itemName) {
    const item = this.items[itemName];
    if (!item) {
      const known = Object.keys(this.items).join(", ");
      throw new Error(`unknown item: ${itemName} (known: ${known})`);
    }
    for (const [stat, delta] of Object.entries(item.effects)) {
      if (this.statDefs[stat]) this.applyDelta(state, stat, delta, `item:${itemName}`);
    }
    state.pet = state.pet || defaultPet();
    state.pet.inventory = state.pet.inventory || {};
    state.pet.inventory[itemName] = (state.pet.inventory[itemName] || 0) + 1;
    state.pet.feedCount = (state.pet.feedCount || 0) + 1;
    state.last_touch = now();
    this.trackStreak(state);
    this.fireWebhook("item", { item: itemName, effects: item.effects });
    return item;
  }

  // ---- random events ----

  rollEvent(state) {
    if (Math.random() > 0.1) return null; // 10% chance per call
    const event = this.events[Math.floor(Math.random() * this.events.length)];
    for (const [stat, delta] of Object.entries(event.effects || {})) {
      if (this.statDefs[stat]) this.applyDelta(state, stat, delta, "event:random");
    }
    state.pet = state.pet || defaultPet();
    state.pet.lastEvent = { text: event.text, ts: now() };
    return event;
  }

  // ---- ASCII art ----

  art(state) {
    const moodLabel = this.label("mood", state.stats.mood);
    return (this.moodArt[moodLabel] || this.moodArt.level || []).join("\n");
  }

  // ---- status display (art + stats + stage) ----

  status(state) {
    const stg = this.stage(state);
    const lines = [];
    lines.push(`${stg.emoji} ${stg.name} — ${stg.description}`);
    lines.push("");
    lines.push(this.art(state));
    lines.push("");
    for (const stat of Object.keys(this.statDefs)) {
      const v = state.stats[stat];
      const bar = progressBar(v, this.statDefs[stat].range);
      lines.push(`  ${stat.padEnd(10)} ${bar} ${this.label(stat, v)} (${v})`);
    }
    const streak = state.pet?.streak || 0;
    if (streak > 0) lines.push(`\n  🔥 streak: ${streak} day${streak !== 1 ? "s" : ""}`);
    const lastEvent = state.pet?.lastEvent;
    if (lastEvent) lines.push(`  💭 ${lastEvent.text}`);
    const achievements = state.pet?.achievements || [];
    if (achievements.length > 0) lines.push(`  🏆 ${achievements.join(", ")}`);
    return lines.join("\n");
  }

  // ---- export card ----

  card(state, format = "markdown") {
    const stg = this.stage(state);
    const streak = state.pet?.streak || 0;
    const total = totalInteractions(state);
    const achievements = state.pet?.achievements || [];
    const lastEvent = state.pet?.lastEvent;

    if (format === "json") {
      return JSON.stringify({
        stage: { name: stg.name, emoji: stg.emoji },
        stats: Object.fromEntries(
          Object.keys(this.statDefs).map((s) => [s, { value: state.stats[s], label: this.label(s, state.stats[s]) }])
        ),
        streak,
        totalInteractions: total,
        achievements,
        lastEvent: lastEvent || null,
      }, null, 2);
    }

    // markdown
    const lines = [];
    lines.push(`## ${stg.emoji} ${stg.name}`);
    lines.push("");
    lines.push(`| Stat | Value | Label |`);
    lines.push(`|------|-------|-------|`);
    for (const stat of Object.keys(this.statDefs)) {
      lines.push(`| ${stat} | ${state.stats[stat]} | ${this.label(stat, state.stats[stat])} |`);
    }
    lines.push("");
    lines.push(`**Streak:** ${streak} days · **Interactions:** ${total} · **Achievements:** ${achievements.length}`);
    if (lastEvent) lines.push(`\n> 💭 ${lastEvent.text}`);
    return lines.join("\n");
  }

  // ---- webhooks ----

  async fireWebhook(event, data) {
    const url = this.webhooks[event] || this.webhooks["*"];
    if (!url) return;
    try {
      await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event, data, ts: now() }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // webhook failures are silent — don't break the main flow
    }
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
  // dev workflow signals
  "deploy-success": (engine, s) => {
    engine.applyDelta(s, "mood", 12, "signal:deploy-success");
    engine.applyDelta(s, "energy", -5, "signal:deploy-success");
    engine.applyDelta(s, "clout", 3, "signal:deploy-success");
  },
  "deploy-failure": (engine, s) => {
    engine.applyDelta(s, "mood", -10, "signal:deploy-failure");
    engine.applyDelta(s, "energy", -8, "signal:deploy-failure");
  },
  "pr-merged": (engine, s) => {
    engine.applyDelta(s, "mood", 8, "signal:pr-merged");
    engine.applyDelta(s, "clout", 5, "signal:pr-merged");
  },
  "issue-closed": (engine, s) => {
    engine.applyDelta(s, "mood", 5, "signal:issue-closed");
    engine.applyDelta(s, "attention", 5, "signal:issue-closed");
  },
  "commit": (engine, s) => {
    engine.applyDelta(s, "energy", -2, "signal:commit");
    engine.applyDelta(s, "mood", 1, "signal:commit");
  },
  "star-received": (engine, s) => {
    engine.applyDelta(s, "clout", 10, "signal:star-received");
    engine.applyDelta(s, "mood", 8, "signal:star-received");
  },
  "test-pass": (engine, s) => {
    engine.applyDelta(s, "mood", 5, "signal:test-pass");
  },
  "test-fail": (engine, s) => {
    engine.applyDelta(s, "mood", -8, "signal:test-fail");
    engine.applyDelta(s, "attention", 10, "signal:test-fail");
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

function progressBar(value, range) {
  const [lo, hi] = range;
  const span = hi - lo;
  const normalized = (value - lo) / span;
  const filled = Math.round(normalized * 10);
  return "█".repeat(Math.max(0, filled)) + "░".repeat(Math.max(0, 10 - filled));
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
