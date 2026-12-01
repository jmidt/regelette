import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";

import { createGameStore, spinCurrentWheel } from "./store.js";
import {
  type ActiveRule,
  createGameFromSelection,
  createWheelDeck,
  type GameSnapshot,
  type LoadedContentPack,
} from "@regelette/shared";

test("game store round-trips a snapshot to sqlite", () => {
  const tempDir = mkdtempSync(join(tmpdir(), "regelette-store-"));
  const store = createGameStore(join(tempDir, "regelette.sqlite3"));

  const game = createGameFromSelection({
    title: "Persistence Test",
    playerNames: ["Ana", "Ben"],
    packRefs: [{
      id: "demo-party-pack",
      label: "Demo Party Pack",
      source: "content/packs/demo-party-pack.md",
      format: "markdown",
      categories: ["challenge", "rule", "action"],
    }],
  });
  game.wheelDeck = [{
    category: "challenge",
    item: {
      ref: { packId: "demo-party-pack", itemId: "c-1" },
      title: "Mime",
      prompt: "Mime a cat.",
      answer: null,
      notes: null,
    },
  }];
  const snapshot: GameSnapshot = {
    game,
    updatedAt: new Date().toISOString(),
    operationLog: [],
    undoStack: [],
    recentEvents: [],
  };

  store.saveGameSnapshot(snapshot);
  const loaded = store.loadLatestGame();

  assert.ok(loaded);
  assert.equal(loaded?.game.title, "Persistence Test");
  assert.equal(loaded?.game.players.length, 2);
  assert.equal(loaded?.game.contentPacks[0]?.id, "demo-party-pack");
  assert.equal(loaded?.game.actionCopiesPerItem, 2);
  assert.equal(loaded?.game.wheelDeck?.[0]?.item.title, "Mime");
});

test("wheel deck draws each challenge and rule once and each action the configured number of times", () => {
  const pack: LoadedContentPack = {
    id: "demo-party-pack",
    label: "Demo Party Pack",
    source: "content/packs/demo-party-pack.md",
    format: "markdown" as const,
    categories: ["challenge", "rule", "action"],
    items: [
      { id: "c-1", category: "challenge" as const, title: "Mime", prompt: "Mime a cat.", answer: null, notes: null },
      { id: "r-1", category: "rule" as const, title: "No like", prompt: "No use of like.", answer: null, notes: null },
      { id: "a-1", category: "action" as const, title: "Double points", prompt: "Double points next time.", answer: null, notes: null },
    ],
  };
  const snapshot: GameSnapshot = {
    game: createGameFromSelection({
      title: "Wheel Test",
      playerNames: ["Ana", "Ben"],
      actionCopiesPerItem: 2,
      packRefs: [{
        id: "demo-party-pack",
        label: "Demo Party Pack",
        source: "content/packs/demo-party-pack.md",
        format: "markdown",
        categories: ["challenge", "rule", "action"],
      }],
    }),
    updatedAt: new Date().toISOString(),
    operationLog: [],
    undoStack: [],
    recentEvents: [],
  };
  snapshot.game.wheelDeck = createWheelDeck(snapshot.game, [pack]);

  const drawnItems = new Map<string, number>();
  let nextSnapshot = snapshot;
  for (let index = 0; index < 4; index += 1) {
    const result = spinCurrentWheel(nextSnapshot, [pack]);
    assert.ok(result);
    if (!result) throw new Error("expected a deck entry");
    assert.equal(result.game.turn.phase, "after_spin");
    assert.equal(result.game.wheelDeck?.length, 3 - index);
    const selected = result.game.stagedOutcome;
    assert.ok(selected);
    const key = `${selected.category}:${selected.item.ref.itemId}`;
    drawnItems.set(key, (drawnItems.get(key) ?? 0) + 1);
    nextSnapshot = result;
  }

  assert.equal(nextSnapshot.game.status, "in_progress");
  assert.equal(nextSnapshot.game.wheelDeck?.length, 0);
  const endResult = spinCurrentWheel(nextSnapshot, [pack]);
  assert.ok(endResult);
  if (!endResult) throw new Error("expected the end result after the deck is exhausted");
  assert.equal(endResult.game.status, "completed");
  assert.equal(endResult.game.stagedOutcome?.item.title, "The End");
  assert.equal(endResult.game.wheelDeck?.length, 0);
  assert.equal(spinCurrentWheel(endResult, [pack]), null);
  assert.deepEqual([...drawnItems.entries()].sort(), [
    ["action:a-1", 2],
    ["challenge:c-1", 1],
    ["rule:r-1", 1],
  ]);
});

test("the spin after the last wheel draw produces The End and completes the game", () => {
  const pack: LoadedContentPack = {
    id: "last-draw-pack",
    label: "Last Draw Pack",
    source: "content/packs/last-draw-pack.md",
    format: "markdown",
    categories: ["challenge"],
    items: [
      { id: "c-1", category: "challenge", title: "Mime", prompt: "Mime a cat.", answer: null, notes: null },
    ],
  };
  const game = createGameFromSelection({
    playerNames: ["Ana"],
    packRefs: [{
      id: pack.id,
      label: pack.label,
      source: pack.source,
      format: pack.format,
      categories: pack.categories,
    }],
  });
  const snapshot: GameSnapshot = {
    game: { ...game, wheelDeck: createWheelDeck(game, [pack]) },
    updatedAt: new Date().toISOString(),
    operationLog: [],
    undoStack: [],
    recentEvents: [],
  };

  const result = spinCurrentWheel(snapshot, [pack]);
  assert.ok(result);
  if (!result) throw new Error("expected the final wheel entry");
  assert.equal(result.game.status, "in_progress");
  assert.equal(result.game.stagedOutcome?.category, "challenge");
  assert.equal(result.game.stagedOutcome?.item.title, "Mime");
  assert.equal(result.recentEvents.at(-1)?.type, "wheel.result");
  assert.equal(result.game.wheelDeck?.length, 0);
  assert.equal(spinCurrentWheel(result, [pack]), null);

  const nextSpinSnapshot: GameSnapshot = {
    ...result,
    game: {
      ...result.game,
      turn: { ...result.game.turn, phase: "waiting_for_spin" },
    },
  };
  const endResult = spinCurrentWheel(nextSpinSnapshot, [pack]);
  assert.ok(endResult);
  if (!endResult) throw new Error("expected the end result");
  assert.equal(endResult.game.status, "completed");
  assert.equal(endResult.game.stagedOutcome?.category, "end");
  assert.equal(endResult.game.stagedOutcome?.item.title, "The End");
  const endEvent = endResult.recentEvents.at(-1);
  assert.ok(endEvent?.type === "wheel.result");
  if (endEvent?.type !== "wheel.result") throw new Error("expected a wheel result event");
  assert.equal(endEvent.result.publicLabel, "The End");
  assert.equal(endEvent.result.selectionMode, "game_end");
});

test("action entries wait in the deck until the current player has a personal active rule", () => {
  const pack: LoadedContentPack = {
    id: "action-gate-pack",
    label: "Action Gate Pack",
    source: "content/packs/action-gate-pack.md",
    format: "markdown",
    categories: ["challenge", "action"],
    items: [
      { id: "c-1", category: "challenge", title: "Mime", prompt: "Mime a cat.", answer: null, notes: null },
      { id: "a-1", category: "action", title: "Delete", prompt: "Remove a rule.", answer: null, notes: null },
    ],
  };
  const game = createGameFromSelection({
    playerNames: ["Ana", "Ben"],
    actionCopiesPerItem: 1,
    packRefs: [{
      id: pack.id,
      label: pack.label,
      source: pack.source,
      format: pack.format,
      categories: pack.categories,
    }],
  });
  const deck = createWheelDeck(game, [pack]);
  const actionEntry = deck.find((entry) => entry.category === "action");
  const challengeEntry = deck.find((entry) => entry.category === "challenge");
  if (!actionEntry || !challengeEntry) throw new Error("expected action and challenge entries");

  const snapshot: GameSnapshot = {
    game: { ...game, wheelDeck: [actionEntry, challengeEntry] },
    updatedAt: new Date().toISOString(),
    operationLog: [],
    undoStack: [],
    recentEvents: [],
  };

  const challengeDraw = spinCurrentWheel(snapshot, [pack]);
  assert.ok(challengeDraw);
  if (!challengeDraw) throw new Error("expected an eligible challenge");
  assert.equal(challengeDraw.game.stagedOutcome?.category, "challenge");
  assert.deepEqual(challengeDraw.game.wheelDeck, [actionEntry]);

  assert.equal(spinCurrentWheel(challengeDraw, [pack]), null);
  assert.deepEqual(challengeDraw.game.wheelDeck, [actionEntry]);

  const activeRule: ActiveRule = {
    id: "rule-1",
    label: "No like",
    scope: "player",
    definitionRef: null,
    sourceCategory: "rule",
    createdAtRound: 1,
    expiresAfterRound: null,
    notes: null,
  };
  const eligibleSnapshot: GameSnapshot = {
    ...challengeDraw,
    game: {
      ...challengeDraw.game,
      turn: { ...challengeDraw.game.turn, phase: "waiting_for_spin" },
      players: challengeDraw.game.players.map((player) =>
        player.id === challengeDraw.game.turn.currentPlayerId
          ? { ...player, activeRules: [activeRule] }
          : player,
      ),
    },
  };
  const actionDraw = spinCurrentWheel(eligibleSnapshot, [pack]);
  assert.ok(actionDraw);
  if (!actionDraw) throw new Error("expected the player to draw the deferred action");
  assert.equal(actionDraw.game.stagedOutcome?.category, "action");
  assert.deepEqual(actionDraw.game.wheelDeck, []);
});
