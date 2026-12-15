# Test and debug a game

Start with a decision that can change hidden information. In the
[sealed-bid auction](examples/custom-game.md#player-observations), Ada has
two cards. Bo can tell **that** Ada bid. Can he tell **which** card she bid?

Save `auction.ts` from the tutorial and the files below in the same directory.
Use the [TypeScript setup](examples/custom-game.md#run-the-typescript-examples).

## Check privacy and rejection

Fork before Ada bids. Play a different card on each branch and compare
everything Bo gets, including the menu. Then submit an out-of-range slot
and verify that the rejection changes neither the position nor the record.

```ts
// test-game.ts
import assert from "node:assert/strict";
import { auction } from "./auction.js";

const high = await auction.create(undefined, { seed: 42, record: true });
const low = high.fork();
try {
  await high.play("Ada", { type: "bid", payload: { slot: 1 } });
  await low.play("Ada", { type: "bid", payload: { slot: 0 } });
  assert.notEqual(high.state.bids.Ada, low.state.bids.Ada);

  const bo = high.forPlayer("Bo");
  assert.deepEqual(bo.observe().view, { hand: [3, 6], bid: null });
  assert.deepEqual(bo.observe(), low.forPlayer("Bo").observe());

  const before = high.state;
  const record = high.exportRecord();
  const outcome = await bo.play({ type: "bid", payload: { slot: 99 } });
  assert.deepEqual(outcome, { status: "rejected", code: "ILLEGAL_MOVE" });
  assert.deepEqual(high.state, before);
  assert.deepEqual(high.exportRecord(), record);
} finally {
  await Promise.all([high.close(), low.close()]);
}
```

Compile and run:

```bash
npx tsc --strict --target ES2022 --module NodeNext --outDir out test-game.ts
node out/test-game.js
```

Success is silent. To see the privacy check fail, temporarily include
`bids: state.bids` in the auction's `view` result. This is why checking only
that a particular card is absent from a rendered label is insufficient.

## Reproduce an interrupted simulation

Here Cy's agent deliberately returns an invalid index in case 7. The host
keeps records for unfinished cases. The simulation result identifies the
failing seat and stage. Only Ada's and Bo's **accepted** bids appear in the record.

```ts
// recover.ts
import assert from "node:assert/strict";
import { simulateBatch, type SimulationBatchOptions } from "hypertoken-monorepo";
import { auction, type Bids, type BidView } from "./auction.js";

const config: SimulationBatchOptions<BidView, Bids> = {
  seed: 42, count: 10, maxDecisions: 3, record: "unfinished",
  createAgents: index => ({
    Ada: () => 1, Bo: () => 0, Cy: () => index === 7 ? -1 : 1,
  }),
};
const report = await simulateBatch(auction, undefined, config);
const entry = report.cases[7];
assert.equal(entry.result.status, "failed");
assert.equal(entry.result.stage, "agent");
assert.equal(entry.result.player, "Cy");
assert.ok(entry.record);
assert.equal(entry.record.decisions.length, 2);

const alone = await simulateBatch(auction, undefined, {
  ...config, startIndex: entry.index, count: 1,
});
assert.deepEqual(alone.cases[0], entry);

const cursor = await auction.debugReplay(entry.record);
try {
  await cursor.seek(cursor.length);
  const cy = cursor.observe("Cy");
  assert.deepEqual(cy.view.hand, [1, 9]);
  const branch = cursor.fork();
  try {
    await branch.play("Cy", cy.legalMoves[1]);
    assert.deepEqual(branch.status(), { phase: "finished", winners: ["Cy"] });
    assert.equal(branch.exportRecord().decisions.length, 3);
    assert.equal(cursor.index, 2);
  } finally {
    await branch.close();
  }
} finally {
  await cursor.close();
}
```

Compile and run `recover.ts` the same way. `startIndex` reruns the **agents**,
so it needs the same strategy code and initial agent state. The debugger
replays **decisions** and works even if an external model is unavailable.
Inspect the cursor on the host. A player should receive only their session.

## Diagnose a failure

| Symptom | What to check |
| --- | --- |
| `ILLEGAL_MOVE` | Read the latest seat menu and submit an exact command, including its payload. Inspect `validate` and rule rejections on the host. |
| `STALE_POSITION` | Refresh the observation or adapter menu. Choose again using the new `menuId`; the same index may now mean something different. |
| `BUSY` or capture refused | Await the current move, then call `await match.whenIdle()` from the host, outside the callback that must finish. |
| `failed` from `playChecked()` | Inspect `message` and `stateMayHaveChanged`. If another writer committed, read the current position before deciding what to do. |
| `stalled` simulation | Compare `activePlayers` with each seat's `legalMoves`. Check whether a terminal position still reports `playing`. |
| `limit` simulation | Check `decisionCount` and look for accepted moves that don't advance the turn. The budget counts no-ops. |
| Recording invalidated | Find a document write outside the move, such as an observer dispatch. Put required effects in `rules`. An earlier exported record can recover the verified prefix. |
| `GameReplayDivergenceError` | Read `component` and `decisionIndex`. For decision `i`, [seek to boundary `i`](concepts/deterministic-replay.md#step-through-a-record) to inspect the last verified state. `null` means setup diverged. |

For replay divergence, check the complete position for `position`, the number
and order of random draws for `random`, projections and menu order for
`observations`, and rule names and firing order for `rules`. A record format
or game version mismatch fails before replay; see [migration](api/migration.md).
