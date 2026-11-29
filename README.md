# Chromium migration

A tool to migrate Chromium browser data across computers.

The goal is to let you choose which profiles to move, preview what will transfer, and restore their history, bookmarks, tabs, spaces, extensions, and local site data without carrying browser caches or overwriting existing profiles. Browser-encrypted data may still require signing in again on the destination.

## Backup

```bash
bun install --frozen-lockfile
bun run dev backup
```

Quit the source browser first. Choose a detected browser or enter its user data folder, then select one or more profiles and the data categories to include. The wizard suggests a ZIP path; you can change the directory and filename. ZIP password protection is on by default.

For a custom path, open `chrome://version` in the source browser and use the parent of **Profile Path**. Dia spaces that share a profile are backed up together. Known caches and SQLite lock files are excluded. Cookie and tab databases are copied as files; some browser-encrypted data may not be usable on another Mac. Restore is not implemented yet.

## Development

```bash
bun test
bun run typecheck
bun run lint
bun run format:verify
bun run deps
```
