import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

import {
  createWheelDeck,
  createGameFromSelection,
  type GameEvent,
  type GameSnapshot,
  type GameState,
  type LoadedContentPack,
  type WheelResultEvent,
  type WheelSpinResult,
} from "@regelette/shared";

const DEFAULT_DB_PATH = fileURLToPath(new URL("../data/regelette.sqlite3", import.meta.url));

export function getDefaultDatabasePath(): string {
  return DEFAULT_DB_PATH;
}

export function createGameStore(dbPath: string = DEFAULT_DB_PATH) {
  mkdirSync(dirname(dbPath), { recursive: true });

  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS games (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      game_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  return {
    saveGameSnapshot(snapshot: GameSnapshot): GameSnapshot {
      db.prepare(
        `
          INSERT INTO games (id, game_json, updated_at)
          VALUES (1, @gameJson, @updatedAt)
          ON CONFLICT(id) DO UPDATE SET
            game_json = excluded.game_json,
            updated_at = excluded.updated_at
        `,
      ).run({
        gameJson: JSON.stringify(snapshot),
        updatedAt: snapshot.updatedAt,
      });

      return snapshot;
    },

    loadLatestGame(): GameSnapshot | null {
      const row = db
        .prepare("SELECT game_json FROM games WHERE id = 1")
        .get() as { game_json?: string } | undefined;

      if (!row?.game_json) {
        return null;
      }

      return JSON.parse(row.game_json) as GameSnapshot;
    },

    clearGame(): void {
      db.prepare("DELETE FROM games WHERE id = 1").run();
    },
  };
}

export function createDefaultSnapshot(): GameSnapshot {
  return {
    game: createGameFromSelection({
      title: "Regelette",
      playerNames: ["Player 1", "Player 2", "Player 3"],
      maxRoomRules: 0,
      packRefs: [],
    }),
    updatedAt: new Date().toISOString(),
    operationLog: [],
    undoStack: [],
    recentEvents: [],
  };
}

export function spinCurrentWheel(
  snapshot: GameSnapshot,
  contentPacks: LoadedContentPack[] = [],
): GameSnapshot | null {
  if (snapshot.game.status === "completed" || snapshot.game.turn.phase !== "waiting_for_spin") {
    return null;
  }

  const wheelDeck = snapshot.game.wheelDeck ?? createWheelDeck(snapshot.game, contentPacks);
  if (wheelDeck.length === 0) {
    const endedAt = new Date().toISOString();
    const result: WheelSpinResult = {
      id: `wheel-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      category: "end",
      publicLabel: "The End",
      selectedItem: null,
      selectionMode: "game_end",
      broadcastAt: endedAt,
    };
    const event: WheelResultEvent = { type: "wheel.result", result };

    return {
      ...snapshot,
      game: {
        ...snapshot.game,
        status: "completed",
        wheelDeck: [],
        turn: {
          ...snapshot.game.turn,
          phase: "after_spin",
        },
        stagedOutcome: {
          category: "end",
          item: {
            ref: { packId: "system", itemId: "the-end" },
            title: "The End",
            prompt: "",
            answer: null,
            notes: null,
          },
          stagedAt: endedAt,
        },
      },
      updatedAt: endedAt,
      recentEvents: [...snapshot.recentEvents, event as GameEvent].slice(-25),
    };
  }

  const activePlayer = snapshot.game.players.find(
    (player) => player.id === snapshot.game.turn.currentPlayerId,
  );
  const canDrawAction = (activePlayer?.activeRules.length ?? 0) > 0;
  const selectedIndex = canDrawAction
    ? 0
    : wheelDeck.findIndex((entry) => entry.category !== "action");
  const selectedEntry = selectedIndex < 0 ? undefined : wheelDeck[selectedIndex];
  if (!selectedEntry) {
    return null;
  }

  const selectedCategory = selectedEntry.category;
  const selectedItem = selectedEntry.item;
  const remainingDeck = wheelDeck.filter((_entry, index) => index !== selectedIndex);

  const result: WheelSpinResult = {
    id: `wheel-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    category: selectedCategory,
    publicLabel: selectedCategory,
    selectedItem,
    selectionMode: "shuffled_deck",
    broadcastAt: new Date().toISOString(),
  };

  const nextState: GameState = {
    ...snapshot.game,
    status: snapshot.game.status === "setup" ? "in_progress" : snapshot.game.status,
    actionCopiesPerItem: snapshot.game.actionCopiesPerItem ?? 2,
    wheelDeck: remainingDeck,
    turn: {
      ...snapshot.game.turn,
      phase: "after_spin",
    },
    stagedOutcome: {
      category: selectedCategory,
      item: selectedItem,
      stagedAt: new Date().toISOString(),
    },
  };

  const event: WheelResultEvent = {
    type: "wheel.result",
    result,
  };

  return {
    ...snapshot,
    game: nextState,
    updatedAt: new Date().toISOString(),
    recentEvents: [...snapshot.recentEvents, event as GameEvent].slice(-25),
  };
}
