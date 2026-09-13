/* Focused deterministic tests for the V1 sync boundary. */
import { Chronicle } from "../core/Chronicle.js";
import { ConsensusCore } from "../core/ConsensusCore.js";
import type { SyncPeerRef, SyncTransport } from "../core/SyncTransport.js";
import { createSyncPeerRef } from "../core/SyncTransport.js";

let passed = 0;
let failed = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

class FakeTransport implements SyncTransport {
  readonly sent: Uint8Array[] = [];
  accept = true;
  private readonly opens = new Set<(peer: SyncPeerRef) => void>();
  private readonly closes = new Set<(peer: SyncPeerRef) => void>();
  private readonly frames = new Set<(peer: SyncPeerRef, frame: Uint8Array) => void>();

  onSyncPeerOpen(listener: (peer: SyncPeerRef) => void): () => void {
    this.opens.add(listener);
    return () => this.opens.delete(listener);
  }
  onSyncPeerClose(listener: (peer: SyncPeerRef) => void): () => void {
    this.closes.add(listener);
    return () => this.closes.delete(listener);
  }
  onSyncFrame(listener: (peer: SyncPeerRef, frame: Uint8Array) => void): () => void {
    this.frames.add(listener);
    return () => this.frames.delete(listener);
  }
  sendSync(_peer: SyncPeerRef, frame: Uint8Array): boolean {
    if (!this.accept) return false;
    this.sent.push(frame);
    return true;
  }
  open(peer: SyncPeerRef): void { for (const listener of this.opens) listener(peer); }
  close(peer: SyncPeerRef): void { for (const listener of this.closes) listener(peer); }
  receive(peer: SyncPeerRef, frame: Uint8Array): void { for (const listener of this.frames) listener(peer, frame); }
}

interface FakeRetryTimer {
  readonly callback: () => void;
  readonly delayMs: number;
  canceled: boolean;
  fired: boolean;
}

class FakeRetryScheduler {
  readonly timers: FakeRetryTimer[] = [];
  cancelCalls = 0;

  schedule(callback: () => void, delayMs: number): FakeRetryTimer {
    const timer: FakeRetryTimer = { callback, delayMs, canceled: false, fired: false };
    this.timers.push(timer);
    return timer;
  }

  cancel(handle: unknown): void {
    this.cancelCalls++;
    (handle as FakeRetryTimer).canceled = true;
  }

  pendingCount(): number {
    return this.timers.filter(timer => !timer.canceled && !timer.fired).length;
  }

  runNext(): FakeRetryTimer {
    const timer = this.timers.find(candidate => !candidate.canceled && !candidate.fired);
    if (!timer) throw new Error("no pending retry timer");
    timer.fired = true;
    timer.callback();
    return timer;
  }
}

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`  ✗ ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function validFrame(): Uint8Array {
  const source = new Chronicle();
  const state = source.initSyncState();
  source.change("boundary", doc => { doc.boundary = true; });
  return source.generateSyncMessage(state).message as Uint8Array;
}

await test("unknown, closed, and stale reconnect peers never allocate state", () => {
  const transport = new FakeTransport();
  const session = new Chronicle();
  let initCalls = 0;
  const init = session.initSyncState.bind(session);
  session.initSyncState = () => { initCalls++; return init(); };
  new ConsensusCore(session, transport);

  const stale = createSyncPeerRef();
  transport.receive(stale, validFrame());
  assert(initCalls === 0, "unknown frame allocated sync state");
  const first = createSyncPeerRef();
  transport.open(first);
  assert(Number(initCalls) === 1, "peer-open did not create exactly one state");
  transport.close(first);
  transport.receive(first, validFrame());
  assert(Number(initCalls) === 1, "closed peer reused sync state");
  const reconnect = createSyncPeerRef();
  transport.open(reconnect);
  assert(reconnect !== first && Number(initCalls) === 2, "reconnect did not get fresh state");
});

await test("exact frame and count boundaries are accepted, then quarantine applies", () => {
  const transport = new FakeTransport();
  const session = new Chronicle();
  const frame = validFrame();
  const core = new ConsensusCore(session, transport, {
    limits: {
      maxFrameBytes: frame.byteLength,
      maxPeerMessages: 2,
      maxPeerBytes: frame.byteLength * 2,
      maxGlobalMessages: 2,
      maxGlobalBytes: frame.byteLength * 2,
      windowMs: 1000,
    },
    now: () => 10,
  });
  const peer = createSyncPeerRef();
  const violations: string[] = [];
  core.on("sync:violation", event => violations.push(event.payload.code));
  transport.open(peer);
  transport.receive(peer, frame);
  transport.receive(peer, frame);
  assert(violations.length === 0, "boundary frames were rejected");
  transport.receive(peer, frame);
  assert(violations.includes("peer-rate-limit"), "count limit did not quarantine");
  transport.receive(peer, frame);
  assert(Number(violations.length) === 1, "quarantined peer continued processing frames");
});

await test("malformed Automerge bytes quarantine before Chronicle receive", () => {
  const transport = new FakeTransport();
  const session = new Chronicle();
  let receives = 0;
  const receive = session.receiveSyncMessage.bind(session);
  session.receiveSyncMessage = (...args) => { receives++; return receive(...args); };
  const core = new ConsensusCore(session, transport);
  const peer = createSyncPeerRef();
  let quarantined = 0;
  core.on("sync:quarantined", () => quarantined++);
  transport.open(peer);
  transport.receive(peer, new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
  assert(receives === 0 && quarantined === 1, "invalid bytes crossed the Chronicle boundary");
});

await test("global count and byte windows apply across active peers", () => {
  const transport = new FakeTransport();
  const session = new Chronicle();
  const frame = validFrame();
  const core = new ConsensusCore(session, transport, {
    limits: {
      maxPeerMessages: 10,
      maxPeerBytes: frame.byteLength * 10,
      maxGlobalMessages: 2,
      maxGlobalBytes: frame.byteLength * 2,
      windowMs: 1000,
    },
    now: () => 1,
  });
  const first = createSyncPeerRef();
  const second = createSyncPeerRef();
  const violations: string[] = [];
  core.on("sync:violation", event => violations.push(event.payload.code));
  transport.open(first);
  transport.open(second);
  transport.receive(first, frame);
  transport.receive(second, frame);
  assert(violations.length === 0, "global boundary values were rejected");
  const third = createSyncPeerRef();
  transport.open(third);
  transport.receive(third, frame);
  assert(violations.includes("global-rate-limit"), "global limit was not enforced");
});

await test("backpressure retries without a new Chronicle change and regenerates", () => {
  const transport = new FakeTransport();
  const session = new Chronicle();
  const peer = createSyncPeerRef();
  const scheduler = new FakeRetryScheduler();
  let generates = 0;
  const generate = session.generateSyncMessage.bind(session);
  session.generateSyncMessage = (...args: Parameters<Chronicle["generateSyncMessage"]>) => {
    generates++;
    return generate(...args);
  };
  const core = new ConsensusCore(session, transport, {
    retryScheduler: scheduler,
    retryInitialDelayMs: 10,
    retryMaxDelayMs: 40,
  });
  transport.accept = false;
  session.change("retry", doc => { doc.retry = true; });
  transport.open(peer);
  assert(transport.sent.length === 0, "rejected frame was counted as accepted");
  assert(scheduler.pendingCount() === 1, "rejected send did not schedule one retry");
  assert(generates === 1, "unexpected initial generation count");
  transport.accept = true;
  scheduler.runNext();
  assert(Number(transport.sent.length) === 1, "retry did not recover without a Chronicle change");
  assert(Number(generates) === 2, "retry did not regenerate the sync message");
  assert(scheduler.pendingCount() === 0, "successful retry left a timer pending");
  core.close();
});

await test("repeated rejects keep one pending retry and use capped backoff", () => {
  const transport = new FakeTransport();
  const session = new Chronicle();
  const scheduler = new FakeRetryScheduler();
  const core = new ConsensusCore(session, transport, {
    retryScheduler: scheduler,
    retryInitialDelayMs: 10,
    retryMaxDelayMs: 20,
  });
  const peer = createSyncPeerRef();
  transport.accept = false;
  session.change("coalesce", doc => { doc.coalesce = true; });
  transport.open(peer);
  session.change("coalesceAgain", doc => { doc.coalesceAgain = true; });
  assert(scheduler.pendingCount() === 1, "repeated rejection queued more than one retry");
  assert(scheduler.timers[0].delayMs === 10, "initial retry delay was not used");
  scheduler.runNext();
  assert(scheduler.pendingCount() === 1, "rejected retry did not replace its timer");
  assert(scheduler.timers[1].delayMs === 20, "retry backoff did not increase");
  scheduler.runNext();
  assert(scheduler.pendingCount() === 1, "retry backoff exceeded the cap or stopped scheduling");
  assert(scheduler.timers[2].delayMs === 20, "retry backoff exceeded its cap");
  transport.accept = true;
  scheduler.runNext();
  assert(scheduler.pendingCount() === 0, "accepted retry left a timer pending");
  transport.accept = false;
  session.change("afterAccept", doc => { doc.afterAccept = true; });
  assert(scheduler.timers[3].delayMs === 10, "successful send did not reset retry backoff");
  core.close();
});

await test("peer close and reopen cannot invoke a stale retry", () => {
  const transport = new FakeTransport();
  const session = new Chronicle();
  const scheduler = new FakeRetryScheduler();
  const core = new ConsensusCore(session, transport, { retryScheduler: scheduler });
  const peer = createSyncPeerRef();
  session.change("stale", doc => { doc.stale = true; });
  transport.accept = false;
  transport.open(peer);
  const staleTimer = scheduler.timers[0];
  transport.close(peer);
  assert(scheduler.pendingCount() === 0, "peer close did not cancel its retry");
  transport.accept = true;
  transport.open(peer);
  assert(transport.sent.length === 1, "reopened peer did not send its fresh sync state");
  staleTimer.callback();
  assert(transport.sent.length === 1, "stale retry acted on a reopened peer state");
  core.close();
});

await test("core close cancels retries and successful send advances once", () => {
  const transport = new FakeTransport();
  const session = new Chronicle();
  const scheduler = new FakeRetryScheduler();
  const core = new ConsensusCore(session, transport, { retryScheduler: scheduler });
  const peer = createSyncPeerRef();
  session.change("close", doc => { doc.close = true; });
  transport.accept = false;
  transport.open(peer);
  const timer = scheduler.timers[0];
  core.close();
  assert(scheduler.cancelCalls === 1, "core close did not cancel the retry timer");
  timer.callback();
  assert(transport.sent.length === 0, "closed core invoked a stale retry");

  const recoveryTransport = new FakeTransport();
  const recoverySession = new Chronicle();
  const recoveryScheduler = new FakeRetryScheduler();
  const recoveryCore = new ConsensusCore(recoverySession, recoveryTransport, {
    retryScheduler: recoveryScheduler,
  });
  const recoveryPeer = createSyncPeerRef();
  recoverySession.change("advance", doc => { doc.advance = true; });
  recoveryTransport.accept = false;
  recoveryTransport.open(recoveryPeer);
  const retry = recoveryScheduler.timers[0];
  recoveryTransport.accept = true;
  recoveryScheduler.runNext();
  retry.callback();
  assert(recoveryTransport.sent.length === 1, "successful send did not advance exactly once");
  recoveryCore.close();
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
