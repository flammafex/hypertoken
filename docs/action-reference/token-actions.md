# Token actions

Token actions return new plain token-shaped values. Tokens are immutable domain
values: these actions do not mutate an existing token in place.

| Type | Payload | Result / effect |
|---|---|---|
| `token:transform` | `{ token, properties? }` | Token copy with properties and `_transformedFrom`. Throws without `token`. |
| `token:attach` | `{ host, attachment, attachmentType? }` | Host copy with an attachment in `_attachments`, tagged with `_attachmentType` (default `"default"`). |
| `token:detach` | `{ host, attachmentId }` | Host copy without the attachment whose `id` matches |
| `token:merge` | `{ tokens, properties?, keepOriginals? }` | `{ merged, originals? }`. Throws with fewer than two tokens. `originals` is set only when `keepOriginals` is true. |
| `token:split` | `{ token, count?, propertiesArray? }` | Array of `count` (default 2) token parts, each with `_splitFrom` |

Merge and split results carry provenance (`_mergedFrom` and `_splitFrom`). The
caller is responsible for placing returned values into a CRDT-backed container.
