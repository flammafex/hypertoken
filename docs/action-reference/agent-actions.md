# Agent actions

These host-side registry actions address the CRDT `doc.agents` map. They store
records, resources and tokens, not decision makers. For a bot or human seat,
give the client a [player session](../api/agent-api.md#live-seats-and-registry-records)
and submit moves through its checked `play()` method.

| Type | Payload | Result / effect |
|---|---|---|
| `agent:create` | `{ id?, name, meta? }` | Creates and returns an agent. Throws if `name` already exists. |
| `agent:remove` | `{ name }` | Deletes an agent |
| `agent:setActive` | `{ name, active? }` | Sets active state |
| `agent:giveResource` | `{ name, resource, amount? }` | Adds a resource amount |
| `agent:takeResource` | `{ name, resource, amount? }` | Subtracts, clamped at zero |
| `agent:addToken` | `{ name, token }` | Adds a token to inventory |
| `agent:removeToken` | `{ name, tokenId }` | Removes and returns a token |
| `agent:get` | `{ name }` | Returns a materialized agent |
| `agent:getAll` | none | Returns an array of materialized agents |
| `agent:transferResource` | `{ from, to, resource, amount? }` | Atomic resource transfer. Throws if the source balance is short. |
| `agent:transferToken` | `{ from, to, tokenId }` | Moves a token and records a transaction |
| `agent:stealResource` | `{ from, to, resource, amount? }` | Transfers `min(amount, source balance)`. A shortfall isn't an error. |
| `agent:stealToken` | `{ from, to, tokenId }` | Moves a token and records a steal |
| `agent:trade` | `{ agent1, agent2, offer1, offer2 }` | Exchanges validated resources/tokens. Throws if an offered token or balance is missing. |
| `agent:drawCards` | `{ name, count? }` | Draws from the attached stack into inventory. Requires a stack. |
| `agent:setMeta` | `{ name, key, value }` | Writes one metadata key. Throws without `key`. |
| `agent:discardCards` | `{ name, tokenIds }` | Removes listed inventory tokens into stack discards. Returns the discarded tokens in `tokenIds` order, without duplicates. Requires a stack. |

Unknown agents and missing tokens throw. `agent:takeResource` clamps at zero
instead of throwing. Values crossing the Automerge boundary must be compatible
with its JSON-like document model.
