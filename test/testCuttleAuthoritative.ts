/*
 * test/testCuttleAuthoritative.ts
 *
 * Direct lifecycle and rollback coverage for the authoritative Cuttle action
 * registry. This file intentionally imports game-actions.js rather than the
 * CRDT snapshot bridge.
 */
import { Engine } from "../engine/Engine.js";
import { getGameInstance } from "../examples/cuttle/game-actions.js";

let passed = 0;
let failed = 0;

function assert(condition: any, message: string): void {
  if (!condition) throw new Error(message);
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function historyTypes(engine: Engine): string[] {
  return engine.history.map((action) => action.type);
}

async function runTest(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(`    ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function createGame(): Promise<Engine> {
  const engine = new Engine();
  await engine.dispatch("cuttle:init", { seed: 4242, variant: "classic" });
  await engine.dispatch("cuttle:register", { clientId: "alice" });
  await engine.dispatch("cuttle:register", { clientId: "bob" });

  const room = (engine.session.state as any).gameState;
  assert(room.gameStarted === true, "two registered players should start the game");
  return engine;
}

async function runWithForcedCommitFailure(
  engine: Engine,
  dispatch: () => Promise<unknown>,
): Promise<Error | null> {
  const session: any = engine.session;
  const originalChange = session.change;
  session.change = function (message: string, callback: Function, source?: string): void {
    if (message === "game:setState") {
      throw new Error("forced authoritative game:setState failure");
    }
    return originalChange.call(this, message, callback, source);
  };

  try {
    await dispatch();
    return null;
  } catch (err) {
    return err as Error;
  } finally {
    session.change = originalChange;
  }
}

console.log("⚔️  Direct authoritative Cuttle lifecycle tests\n");

await runTest("authoritative action rollback preserves local game and history", async () => {
  const engine = await createGame();
  const game = getGameInstance(engine)!;
  const gameBefore = game.getState();
  const roomBefore = clone((engine.session.state as any).gameState);
  const historyBefore = historyTypes(engine);

  const error = await runWithForcedCommitFailure(engine, () => engine.dispatch("cuttle:action", {
    action: "draw",
    clientId: "bob",
  }));

  assert(error !== null, "authoritative action commit failure should reject");
  assert(JSON.stringify(game.getState()) === JSON.stringify(gameBefore), "failed action must restore local game");
  assert(JSON.stringify((engine.session.state as any).gameState) === JSON.stringify(roomBefore), "failed action must preserve room state");
  assert(JSON.stringify(historyTypes(engine)) === JSON.stringify(historyBefore), "failed action must preserve outer history");
});

await runTest("authoritative reset rollback preserves local game and history", async () => {
  const engine = await createGame();
  const game = getGameInstance(engine)!;
  const gameBefore = game.getState();
  const roomBefore = clone((engine.session.state as any).gameState);
  const historyBefore = historyTypes(engine);

  const error = await runWithForcedCommitFailure(engine, () => engine.dispatch("cuttle:reset", { seed: 9898 }));

  assert(error !== null, "authoritative reset commit failure should reject");
  assert(JSON.stringify(game.getState()) === JSON.stringify(gameBefore), "failed reset must restore local game");
  assert(JSON.stringify((engine.session.state as any).gameState) === JSON.stringify(roomBefore), "failed reset must preserve room state");
  assert(JSON.stringify(historyTypes(engine)) === JSON.stringify(historyBefore), "failed reset must preserve outer history");
});

await runTest("final ready transition commits one batch and one outer action", async () => {
  const engine = await createGame();

  await engine.dispatch("cuttle:ready", { clientId: "alice" });
  const beforeFinalReadyHistory = historyTypes(engine);
  const waitingRoom = (engine.session.state as any).gameState;
  assert(waitingRoom.readyForNextGame[0] === true, "first ready player should be recorded");

  const messages: string[] = [];
  const session: any = engine.session;
  const originalChange = session.change;
  session.change = function (message: string, callback: Function, source?: string): void {
    messages.push(message);
    return originalChange.call(this, message, callback, source);
  };

  try {
    await engine.dispatch("cuttle:ready", { clientId: "bob" });
  } finally {
    session.change = originalChange;
  }

  assert(
    messages.filter((message) => message === "game:setState").length === 1,
    `final ready should commit one game:setState batch, got ${JSON.stringify(messages)}`,
  );
  assert(engine.history.length === beforeFinalReadyHistory.length + 1, "final ready should add one outer history entry");
  assert(engine.history[engine.history.length - 1].type === "cuttle:ready", "final history entry should be cuttle:ready");

  const room = (engine.session.state as any).gameState;
  assert(JSON.stringify(room.readyForNextGame) === "{}", "final ready should clear ready markers");
  assert(room.gameStarted === true, "final ready should restart the room");
  assert(room.history.length === 0, "final ready should clear game action history");
  assert(getGameInstance(engine)!.getState().turnNumber === 0, "final ready should reset the Cuttle game");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
