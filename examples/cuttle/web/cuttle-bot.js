/*
 * Copyright 2026 The Carpocratian Church of Commonality and Equality, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Get the point value of a card rank
 */
function getCardPointValue(rank) {
  if (rank === 'A') return 1;
  if (['J', 'Q', 'K'].includes(rank)) return 0;
  return parseInt(rank) || 0;
}

/**
 * Find a card by ID in the observation data (for AI scoring)
 */
function findCardInObservation(cardId, obs) {
  // Check hand
  let card = obs.myHand.find(c => c.id === cardId);
  if (card) return card;

  // Check seven revealed/drawn cards
  if (obs.sevenDrawnCard && obs.sevenDrawnCard.id === cardId) return obs.sevenDrawnCard;
  if (obs.sevenRevealedCards) {
    card = obs.sevenRevealedCards.find(c => c.id === cardId);
    if (card) return card;
  }

  // Check scrap
  card = obs.scrap.find(c => c.id === cardId);
  if (card) return card;

  return null;
}

/**
 * Calculate threat level from opponents (0-1 scale)
 * Higher = more urgent to act defensively
 */
function calculateThreatLevel(obs) {
  let maxThreat = 0;

  // Check all opponents
  for (const opp of obs.opponents) {
    const progress = opp.points / opp.goal;
    maxThreat = Math.max(maxThreat, progress);
  }

  return maxThreat;
}

/**
 * Score an action for the AI
 * Higher score = better action
 */
function scoreAction(action, obs) {
  const parts = action.split(':');
  const actionType = parts[0];
  const cardId = parts[1] ? parseInt(parts[1]) : null;
  const targetId = parts[2] ? parseInt(parts[2]) : null;

  const card = cardId !== null ? findCardInObservation(cardId, obs) : null;
  const threatLevel = calculateThreatLevel(obs);
  const pointsToWin = obs.myGoal - obs.myPoints;

  // Base scores by action type
  let score = 0;

  // =========================================================================
  // WINNING MOVES - Highest priority
  // =========================================================================

  if (actionType === 'point' && card) {
    const pointValue = getCardPointValue(card.rank);
    if (pointValue >= pointsToWin) {
      return 10000; // Instant win!
    }
    // Score based on how close this gets us to winning
    score = 100 + pointValue * 10;
    // Bonus if we're close to winning
    if (obs.myPoints + pointValue >= obs.myGoal * 0.7) {
      score += 50;
    }
  }

  // =========================================================================
  // SCUTTLING - Deny opponent points
  // =========================================================================

  if (actionType === 'scuttle' && card) {
    // Find target card value
    let targetValue = 0;
    for (const opp of obs.opponents) {
      for (const pc of opp.pointCards) {
        if (pc.card.id === targetId) {
          targetValue = getCardPointValue(pc.card.rank);
          break;
        }
      }
    }

    // Base score for scuttling
    score = 80 + targetValue * 8;

    // Higher priority if opponent is close to winning
    if (threatLevel > 0.6) {
      score += 100 * threatLevel;
    }

    // Prefer scuttling high-value targets
    if (targetValue >= 8) score += 30;
  }

  // =========================================================================
  // ONE-OFFS - Tactical plays
  // =========================================================================

  if (actionType === 'oneoff' && card) {
    const rank = card.rank;

    switch (rank) {
      case 'A': // Destroy all point cards
        // Great if opponent has many points
        let totalOppPoints = 0;
        for (const opp of obs.opponents) {
          totalOppPoints += opp.points;
        }
        if (totalOppPoints > obs.myPoints + 5) {
          score = 200 + totalOppPoints * 5;
        } else if (totalOppPoints > 10) {
          score = 100 + totalOppPoints * 3;
        } else {
          score = 20; // Not worth it if opponent has few points
        }
        break;

      case '2': // Destroy target permanent (when used as one-off)
        score = 60;
        // Prioritize destroying Kings (reduces their goal) and Queens (protection)
        // Target info would be in parts[2] if specified
        break;

      case '3': // Retrieve from scrap
        score = 40;
        // Better if there are good cards in scrap
        if (obs.scrap.some(c => ['K', 'Q', 'A'].includes(c.rank))) {
          score = 70;
        }
        break;

      case '4': // Force opponent to discard 2
        score = 55;
        // Better against opponent with many cards
        const targetOpp = obs.opponents[0]; // Primary opponent
        if (targetOpp && targetOpp.handSize >= 5) {
          score = 85;
        }
        break;

      case '5': // Discard 1, draw 3
        score = 50;
        // Better if we have low hand size
        if (obs.myHand.length <= 3) {
          score = 75;
        }
        break;

      case '6': // Destroy all permanents
        let totalPermValue = 0;
        for (const opp of obs.opponents) {
          totalPermValue += opp.permanents.length * 15;
          // Extra value for destroying Kings
          totalPermValue += opp.permanents.filter(p => p.type === 'king').length * 20;
        }
        // Subtract value of our own permanents
        totalPermValue -= obs.myPermanents.length * 10;
        score = Math.max(10, 50 + totalPermValue);
        break;

      case '7': // Draw and play from deck
        score = 65;
        break;

      case '9': // Return permanent to hand
        score = 70;
        // Prioritize bouncing Kings
        break;
    }

    // Boost one-offs when opponent is threatening
    if (threatLevel > 0.7 && ['A', '6', '9'].includes(rank)) {
      score += 80;
    }
  }

  // =========================================================================
  // PERMANENTS - Long-term advantage
  // =========================================================================

  if (actionType === 'permanent' && card) {
    const rank = card.rank;

    switch (rank) {
      case 'K': // King reduces goal
        // Very valuable! Each King makes winning easier
        const currentKings = obs.myPermanents.filter(p => p.type === 'king').length;
        score = 180 - currentKings * 30; // Less valuable if we already have Kings
        // Even more valuable if we're behind
        if (obs.myPoints < obs.opponents[0]?.points) {
          score += 40;
        }
        break;

      case 'Q': // Queen protects from targeting
        score = 90;
        // More valuable if opponent has targeting cards (we can't always know)
        if (!obs.myPermanents.some(p => p.type === 'queen')) {
          score += 20; // First Queen is most valuable
        }
        break;

      case '8': // Glasses - see opponent's hand
        score = 45;
        break;
    }
  }

  // =========================================================================
  // JACK - Steal point cards
  // =========================================================================

  if (actionType === 'permanent' && card && card.rank === 'J') {
    // Jack targets a point card to steal
    let targetValue = 0;
    for (const opp of obs.opponents) {
      for (const pc of opp.pointCards) {
        if (pc.card.id === targetId) {
          targetValue = getCardPointValue(pc.card.rank);
          break;
        }
      }
    }
    score = 120 + targetValue * 10;

    // Check if this would win the game
    if (obs.myPoints + targetValue >= obs.myGoal) {
      return 9500; // Almost as good as direct win
    }
  }

  // =========================================================================
  // COUNTER DECISIONS
  // =========================================================================

  if (actionType === 'counter') {
    const pending = obs.pendingOneOff;
    if (pending) {
      const oneOffRank = pending.card.rank;

      // Always counter Aces and 6s if they hurt us significantly
      if (oneOffRank === 'A' && obs.myPoints > 10) {
        score = 300; // Counter the Ace!
      } else if (oneOffRank === '6' && obs.myPermanents.length >= 2) {
        score = 250; // Protect our permanents
      } else if (oneOffRank === '4') {
        score = 150; // Counter discard
      } else if (oneOffRank === '9' && obs.myPermanents.some(p => p.type === 'king')) {
        score = 200; // Protect our King
      } else {
        score = 50; // Generic counter value
      }
    }
  }

  if (actionType === 'pass') {
    // Passing is usually low priority, but sometimes correct
    if (obs.phase === 'counter') {
      // In counter phase, passing is often fine if the one-off isn't too scary
      score = 30;
    } else {
      score = 5;
    }
  }

  // =========================================================================
  // DRAWING - Default action when nothing better
  // =========================================================================

  if (actionType === 'draw') {
    score = 25;
    // Drawing is better with low hand size
    if (obs.myHand.length <= 2) {
      score = 45;
    }
    // Drawing is worse when close to winning (should be playing cards)
    if (pointsToWin <= 5) {
      score = 10;
    }
  }

  // =========================================================================
  // DISCARD DECISIONS (for 4 and 5 effects)
  // =========================================================================

  if (actionType === 'discard' || actionType === 'five_discard') {
    if (card) {
      // Prefer discarding low-value cards
      const pointValue = getCardPointValue(card.rank);
      // Invert: lower point value = higher score for discarding
      score = 100 - pointValue * 8;
      // Never want to discard Kings or Queens
      if (['K', 'Q'].includes(card.rank)) {
        score = 5;
      }
    }
  }

  // =========================================================================
  // CHOOSE FROM SCRAP (for 3 effect)
  // =========================================================================

  if (actionType === 'choose') {
    if (card) {
      // Prefer retrieving high-value cards
      if (card.rank === 'K') score = 150;
      else if (card.rank === 'Q') score = 120;
      else if (card.rank === 'A') score = 100;
      else if (['2', '9'].includes(card.rank)) score = 80;
      else score = 30 + getCardPointValue(card.rank) * 5;
    }
  }

  // =========================================================================
  // SEVEN ACTIONS - Play from revealed cards
  // =========================================================================

  if (actionType.startsWith('seven_')) {
    // Strip 'seven_' prefix and score the underlying action
    const subAction = action.replace('seven_', '');
    score = scoreAction(subAction, obs);
    // Slight bonus since we're forced to play something
    score += 5;
  }

  if (actionType === 'scrap_seven') {
    // Scrapping is usually bad, only do if card is truly useless
    score = 15;
  }

  // =========================================================================
  // JOKER (Cutthroat/Team variants)
  // =========================================================================

  if (actionType === 'joker') {
    // Stealing a royal is powerful
    score = 200;
  }

  // =========================================================================
  // THREAT-BASED ADJUSTMENTS
  // =========================================================================

  // If opponent is very close to winning, boost aggressive/defensive actions
  if (threatLevel > 0.8) {
    if (['scuttle', 'oneoff', 'counter'].includes(actionType)) {
      score *= 1.5;
    }
  }

  // Add small random factor to break ties (1-5 points)
  score += Math.random() * 5;

  return score;
}

/**
 * Select the best action from a list using heuristic scoring
 */
export function selectBestAction(actions, view) {
  const me = view.players[view.seat];
  const obs = {
    ...view, myHand: me.hand, myPoints: me.points, myGoal: me.goal, myPermanents: me.permanents,
    opponents: view.players.filter((_, i) => i !== view.seat),
  };
  if (actions.length === 0) return null;
  if (actions.length === 1) return actions[0];

  let bestAction = actions[0];
  let bestScore = -Infinity;

  for (const action of actions) {
    const score = scoreAction(action, obs);
    if (score > bestScore) {
      bestScore = score;
      bestAction = action;
    }
  }

  return bestAction;
}
