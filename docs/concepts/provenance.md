# Provenance

Provenance means the records you keep about where a piece came from. Generic token actions produce new values and return a reference to their parent tokens:

| Action | Parent IDs on the result |
| --- | --- |
| `token:merge` | The new token's `_mergedFrom` lists its source token IDs. |
| `token:split` | Each result's `_splitFrom` names the source token ID. |

These actions do not update the original tokens, place the results, or write a complete ancestry record. If your game needs timestamps, links in both directions, or an audit log, record those explicitly. Parent IDs alone do not enforce ownership, scarcity, or legality.
