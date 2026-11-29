# Chromium migration

A tool to migrate Chromium browser data across computers.

The goal is to let you choose which profiles to move, preview what will transfer, and restore their history, bookmarks, tabs, spaces, extensions, and local site data without carrying browser caches or overwriting existing profiles. Browser-encrypted data may still require signing in again on the destination.

```bash
bun install --frozen-lockfile
bun run typecheck
bun run lint
bun run format:verify
bun run deps
```
