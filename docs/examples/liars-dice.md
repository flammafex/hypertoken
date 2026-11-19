# Liar’s Dice

Players roll dice privately, then raise bids about how many dice show a particular face across all players. When someone challenges a bid, the loser gives up a die. The last player with dice wins.

```bash
npm run bridge -- --env liars-dice --players 3 --dice 5
```

`LiarsDiceAEC` exposes each player's own dice, public bids, and a mask of legal choices. Use it in [TypeScript](../ai/rl-environments.md) or through the [Python bridge](../ai/python-bridge.md).
