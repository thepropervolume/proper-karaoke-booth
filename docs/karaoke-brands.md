# Karaoke brand catalog

KaraBooth uses the checked-in [brand catalog v1](../src/domain/karaoke-brands.v1.json) offline. The catalog maps a DJ prefix to a readable Brand and recognizes common spellings. **DJ Code** shows only the prefix. **Track Number** is a separate optional column. A local production number such as `PVOL-0123` shows `PVOL` and **The Proper Volume**. The `KV` prefix and **Karaoke Version** alias show **KaraFun**. Recording identities, producer track numbers used by providers, and cache directories keep their own values.

To prepare the same seed for the website and other integrations, render and review the MySQL 8 migration from the canonical JSON:

```sh
node scripts/render-brand-catalog-seed.mjs > release/karaoke-brand-catalog-v1.sql
```

Use a dedicated UTF-8 MySQL database for the brand catalog. The existing Karaoke Nerds database has a versioned inventory of verified upstream brands, pages and recording IDs. A broader display-name mapping has different provenance and should have its own tables and migration history. In particular, none of the aliases in this catalog verifies a Karaoke Nerds page slug.

On a disposable instance first, apply the generated SQL with the brand migrator account and confirm the revision, source SHA-256, row count and sample lookups for `KV`, `PVOL` and `PINOYVT`. The initial table creation uses MySQL DDL, which commits separately. A transaction adds the revision and all its rows. An already applied version should be validated by hash, rather than applied again. Run the client in batch mode without continuing on errors. Future revisions should insert a new immutable set. Consumers can remain pinned to the previous revision during testing or rollback.

An approved server deployment can grant the website and integrated read service SELECT on these tables using separate existing server-side identities. Pin each consumer to a checked revision. A public website can serve the versioned display names and aliases through its own application interface. Desktop and mobile clients should use their packaged fallback or a bounded read response through the integration service. They have no direct database access. KaraBooth reads the packaged mapping. The separate database holds the same versioned seed. A website or other consumer can opt into reading it through a read-only service.
