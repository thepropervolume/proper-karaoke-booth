# Local API design and scope

The authenticated loopback API and CLI work with an active KaraBooth desktop profile. The host provides state, saved recordings, singers, reports, cache and provider status, settings, shortcuts, Live Queue, and update operations. Queue and playback changes have independent desktop opt-ins. The API delegates to the active host and its existing storage authority. [Implemented routes and commands](local-control-api.md), [OpenAPI](local-control-openapi.yaml)

Revisioned queue commands use caller-supplied IDs, host epochs, expected revisions, and durable receipts. Repeating an identical command in its original epoch returns that receipt. For other actions with an uncertain outcome, clients should read current state before issuing another change.

A broader authority could add multiple permission scopes, show and user management, personal libraries, imports, catalog and provider management, output discovery, policy, and events. Each new surface must authenticate and authorize requests, enforce ownership and content rules on both lists and direct lookups, redact secrets, and document IDs, pagination, errors, capabilities, and event schemas. LAN binding would require explicit opt-in and independently secured TLS. An event connection would require revocation and a fresh authorized snapshot on reconnect.
