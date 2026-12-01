# Decisions

## 2026-10-18

### Repository Shape

- Use a monorepo with `apps/` and `packages/`
- Keep shared contracts and domain models in `packages/shared`
- Keep SQLite access in the server layer

### Stack

- Node.js + TypeScript for the game server
- React + Vite for both browser clients
- SQLite for local persistence

### Initial Runtime Assumption

- One machine hosts the server and serves browser clients over a local network

### MVP Product Constraints

- Support mixed trivia, prompts, and challenge content
- Support one active saved game session in the first release
- Assume open GM dashboard access on a trusted LAN for MVP

### Gameplay Direction

- Use a turn-based structure where the active contestant spins the wheel
- Use three wheel categories: challenge, rule, and action
- Reveal only the category publicly at first while the GM sees the selected item
- Determine the winner by highest score when the final “The End” result is shown
- Increase point value based on the number of active rules affecting a contestant
- Keep rule enforcement and point allocation under GM control rather than hard-coding adjudication into the engine
- Support room-wide rules and rule allocation beyond the active contestant
- Count expiring rules in full-table rounds
- Allow new rules to enter a temporary pool before GM assignment

### Director Model

- Support category weighting to shape pacing across the game
- Allow complete override of random outcomes when the GM needs a scripted result
- Keep director behavior flexible enough to shape pacing and delay actions
- Load director behavior from a predetermined file before a game starts

### Content Authoring Direction

- Keep challenge, rule, and action repositories in simple human-editable files
- Prefer lightweight text formats such as Markdown or TOML over hard-coded content

### Shared State Direction

- Keep player order directly in the shared state and track the active player explicitly
- Represent assigned rules as concrete active-rule instances so duplicates and split rules can coexist
- Keep a single staging slot for the latest wheel result result
- Keep separate rule pools for unassigned rules and room-wide rules
- Store loaded content-pack references and an optional loaded director reference in the game state
- Keep transient wheel visualization out of durable state; persist the remaining deck and broadcast each draw as an event
- Track reversible applied operations in serializable history structures so undo remains possible

### Command And Event Direction

- Treat `wheel.spin` as a command rather than a durable state mutation
- Broadcast `wheel.result` as an event that clients such as the TV can visualize
- Keep the operation log limited to applied durable mutations only
- Favor mutation-shaped operations such as score changes, staged-outcome changes, rule moves, and turn advance
- Support GM-friendly score increment and decrement commands in addition to lower-level score mutations
- Let `turn.advance` follow fixed player order and perform round rollover automatically
- Keep rule duplication constrained to creating a copy in the unassigned pool
- Do not support arbitrary rule creation or rule field updates as shared operations

## 2026-10-19

### Live MVP Turn Model

- Use exactly two turn phases for the playable loop: waiting_for_spin and after_spin
- Do not keep intermediate or transitory phases in the durable model; they create stale UI state and muddy the GM flow
- Treat a spin as a mutating state action that immediately advances the game to the post-spin state with the selected staged outcome visible
- Require the GM to resolve a staged outcome and explicitly advance the turn before the next player becomes active
- If the staged outcome is a rule or action, leave it in the result box until the GM resolves it; advancing the turn is rejected while that slot remains occupied

### Client Flow

- Keep the TV client read-only and state-driven from the server snapshot
- Keep the GM dashboard as the write surface for spin, scoring, and turn resolution actions
- Allow a new game reset by entering a title and player list, then re-seeding the shared state from the server
- Expose a `maxRoomRules` option during new-game setup so the GM controls the room-wide rule cap at creation time

### Room Rule Capacity

- Default the room-wide rule cap to `0` so a new game starts with no active room rules unless configured otherwise
- Enforce FIFO eviction when a new room rule is added beyond the configured cap
- Keep the queue behavior deterministic and server-authoritative so both GM and TV clients show the same state

### Persistence Assumption

- The app persists only one active game snapshot at a time, matching the MVP requirement for a single local-network session
- In startup, the app restores the latest saved snapshot if one exists; otherwise it creates a fresh default game state

### Package Manager Choice

- Use `npm` workspaces for now because `pnpm` is not installed in the current environment
- Revisit `pnpm` later only if workspace performance or ergonomics justify the switch

## 2026-11-26

### Wheel Deck

- Start each game with a shuffled deck containing one copy of each challenge and rule and a configurable number of copies of each action; default to two
- Persist the remaining deck in the game snapshot so draws do not repeat after a restart
- Do not send the remaining deck to browser clients; it contains unrevealed content
- Keep deck consumption when undoing other game operations; undo must not put a drawn item back
- Draw uniformly from the remaining deck; category weighting follows naturally from the number of entries
- Do not let a player draw an action until they have at least one personally assigned active rule
- Keep skipped actions in the shuffled deck so another eligible player can draw them later
- Do not count room-wide rules as the player's personal rules for this eligibility check

## 2026-12-01

### Game End

- Remove the fixed-round limit; the content deck determines the game's length
- After the deck is exhausted, show “The End” on the next spin and complete the game
- Keep round and deck progress off the TV; show completion only in the GM dashboard
