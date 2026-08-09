/*
 * Copyright 2025 The Carpocratian Church of Commonality and Equality, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 */

import { Engine } from '../engine/Engine.js';
import { BlackjackGame } from '../examples/blackjack/game.js';
import { MultiagentBlackjackGame } from '../examples/blackjack/multiagent-game.js';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  const terminalCase = async (seed: number, expectedResult: string, expectedBankroll: number) => {
    const terminalGame = new BlackjackGame({ seed, initialBankroll: 1000 } as any);
    await terminalGame._ready;
    await terminalGame.setBet(10);
    await terminalGame.deal();
    let terminalCommits = 0;
    terminalGame.engine.on('engine:action', (event: any) => {
      if (event.payload?.payload?.type === 'game:setState') terminalCommits++;
    });
    const result = await terminalGame.stand();
    assert(terminalCommits === 1, `seed ${seed} terminal settlement must use one state commit`);
    return { terminalGame, result, expectedResult, expectedBankroll };
  };

  for (const [seed, result, bankroll] of [[0, 'agent', 1010], [6, 'push', 1000], [2, 'dealer', 990]] as const) {
    const settled = await terminalCase(seed, result, bankroll);
    assert(settled.result.result === settled.expectedResult, `seed ${seed} must produce ${settled.expectedResult}`);
    assert(settled.terminalGame.getAgent()?.resources.bankroll === settled.expectedBankroll, `seed ${seed} must settle bankroll`);
    assert(settled.terminalGame.getAgent()?.resources.currentBet === 0, `seed ${seed} must reset currentBet`);
  }

  const insuranceGame = new BlackjackGame({ seed: 44, initialBankroll: 1000 } as any);
  await insuranceGame._ready;
  await insuranceGame.setBet(10);
  const insuranceDeal = await insuranceGame.deal();
  assert(insuranceDeal.canInsurance, 'insurance fixture must show a dealer Ace');
  await insuranceGame.takeInsurance();
  let insuranceCommits = 0;
  insuranceGame.engine.on('engine:action', (event: any) => {
    if (event.payload?.payload?.type === 'game:setState') insuranceCommits++;
  });
  const insuranceResult = await insuranceGame.stand();
  assert(insuranceCommits === 1, 'insurance terminal settlement must use one state commit');
  assert(insuranceResult.result === 'push', 'insurance fixture must resolve the main hand as a push');
  assert(insuranceGame.getAgent()?.resources.bankroll === 1010, 'insurance payout and push must settle atomically');
  assert(insuranceGame.getAgent()?.resources.currentBet === 0, 'insurance terminal outcome must reset currentBet');
  assert(insuranceGame.getAgent()?.resources.insuranceBet === 0, 'insurance terminal outcome must reset insuranceBet');

  const game = new BlackjackGame({ seed: 17, initialBankroll: 1000 } as any);
  await game._ready;

  const persisted = game.engine.session.state as any;
  assert(persisted.blackjack?.agents?.Player?.handZone === 'agent-hand', 'single-player handZone must be persisted');

  await game.setBet(25);
  assert(game.getAgent()?.resources.currentBet === 25, 'setBet must persist the current bet');
  await game.deal();
  assert(game.getAgent()?.resources.bankroll === 975, 'deal must deduct exactly the bet amount');

  const detached = game.getAgents();
  detached[0].resources.bankroll = 1;
  assert(game.getAgent()?.resources.bankroll === 975, 'detached agent snapshots must not be writable');
  const detachedEngineAgent = game.engine._agents[0] as any;
  detachedEngineAgent.name = 'changed';
  assert(game.engine._agents[0].name === 'Player', 'Engine identity snapshots must not be writable');

  let stateCommits = 0;
  game.engine.on('engine:action', (event: any) => {
    if (event.payload?.payload?.type === 'game:setState') stateCommits++;
  });
  await game.hit();
  assert(stateCommits === 1, 'one Blackjack operation must use one lifecycle/resource state commit');

  game.engine.session.change('remote lifecycle', (doc: any) => {
    doc.blackjack.lifecycle.result = 'peer-reload';
  }, 'peer-id-remote');
  assert(game.getGameState().result === 'peer-reload', 'defined peer-id source must reload Blackjack state');

  const hostEngine = new Engine();
  const host = new MultiagentBlackjackGame(hostEngine, {
    isHost: true,
    numAgents: 2,
    agentNames: ['Alice', 'Bob'],
    initialBankroll: 1000,
    seed: 21,
  } as any);
  await host._ready;
  const hostState = hostEngine.session.state as any;
  assert(hostState.blackjack.agents.Alice.handZone === 'agent-0-hand', 'host must persist Alice handZone');
  assert(hostState.blackjack.agents.Bob.handZone === 'agent-1-hand', 'host must persist Bob handZone');
  await host.setBet('Alice', 10);
  const hostActionOrder: string[] = [];
  hostEngine.on('engine:action', (event: any) => {
    const type = event.payload?.payload?.type;
    if (type === 'game:setState' || type === 'game:loopStart') hostActionOrder.push(type);
  });
  await host.deal();
  assert(host.getAgent('Alice')?.resources.bankroll === 990, 'multiagent deal must deduct Alice bet exactly');
  assert(hostActionOrder.indexOf('game:setState') < hostActionOrder.indexOf('game:loopStart'), 'multiagent resources must commit before loop start');

  const clientEngine = new Engine();
  const client = new MultiagentBlackjackGame(clientEngine, {
    isHost: false,
    numAgents: 2,
    agentNames: ['Alice', 'Bob'],
  } as any);
  await client._ready;
  clientEngine.session.loadFromBase64(hostEngine.session.saveToBase64());
  assert(client.getAgent('Alice')?.handZone === 'agent-0-hand', 'client must reload persisted hand zones');
  assert(client.getAgent('Alice')?.resources.bankroll === 990, 'client must sync betting resources');
  assert(client.getAgent('Alice')?.resources.currentBet === 10, 'client must sync lifecycle betting fields');

  let splitGame: BlackjackGame | null = null;
  for (let seed = 0; seed < 100 && !splitGame; seed++) {
    const candidate = new BlackjackGame({ seed, initialBankroll: 1000 } as any);
    await candidate._ready;
    await candidate.setBet(10);
    const state = await candidate.deal();
    if (state.canSplit) splitGame = candidate;
  }
  assert(splitGame !== null, 'a deterministic split fixture must be found');
  const split = await splitGame.split();
  assert(split.splitHands.length === 2, 'split must create two hands');
  const splitHit = await splitGame.hitSplitHand();
  assert(splitHit.currentHand === 0 && !splitHit.splitHands[0].busted, 'non-busting split hit must stay on the first hand');
  const splitAdvance = await splitGame.standSplitHand();
  assert(splitAdvance.currentHand === 1 && !splitAdvance.gameOver, 'single-player split stand must advance to the second hand');
  const splitState = splitGame.engine.session.state as any;
  assert(splitState.zones['agent-hand'].length === 3, 'split hit must keep the new card on the original hand');
  assert(splitState.zones['agent-hand-split'].length === 2, 'split must move and deal cards in the split zone');

  const splitHostEngine = new Engine();
  const splitHost = new MultiagentBlackjackGame(splitHostEngine, {
    isHost: true,
    numAgents: 2,
    agentNames: ['Alice', 'Bob'],
    initialBankroll: 1000,
    seed: 1,
  } as any);
  await splitHost._ready;
  await splitHost.setBet('Alice', 10);
  await splitHost.deal();
  const splitAgent = splitHost.getAgent('Alice')!;
  const splitCards = splitHostEngine.space.zone(splitAgent.handZone).map((placement: any) => placement.tokenSnapshot);
  assert(splitCards[0].label === splitCards[1].label, 'multiagent split fixture must deal a pair');
  await splitHost.split();
  await splitHost.hit();
  assert(splitHost.getActiveAgent()?.name === 'Alice' && splitHost.getAgent('Alice')?.resources.playingSplitHand === 0,
    'multiagent non-busting split hit must keep the same hand and agent');
  await splitHost.stand();
  assert(splitHost.getActiveAgent()?.name === 'Alice' && splitHost.getAgent('Alice')?.resources.playingSplitHand === 1,
    'multiagent first split hand must advance to its second hand before another agent');

  console.log('Blackjack integration tests passed');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
