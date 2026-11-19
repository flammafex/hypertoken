# Automerge and Yjs

Automerge and Yjs are CRDT libraries. HyperToken uses Automerge for its game
document and adds game-oriented building blocks: immutable pieces, decks and
draw pools, board zones, actions, agents, and rules.

Those abstractions are useful only when they match the domain. Use Automerge or
Yjs directly for a general collaborative document, especially when their data
types and ecosystem are a better fit. HyperToken does not replace either
library; it is a domain layer with its own conflict and document-growth costs.
