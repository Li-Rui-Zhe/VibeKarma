# Security Policy

VibeKarma interacts with a local Codex installation and a visible desktop window. Process execution, credentials, captured context, and local storage are therefore treated as security-sensitive.

## Reporting

Please report vulnerabilities privately to the repository owner before opening a public issue. Include the affected version, reproduction steps, and the expected security impact. Do not include real API keys, auth files, or other credentials in a report.

## Design boundaries

- The React frontend cannot execute arbitrary shell commands. Native operations are exposed through a fixed set of Tauri commands.
- Authentication remains owned by the locally installed Codex CLI. VibeKarma does not copy API keys or Codex authentication files into its data store.
- VibeKarma prefers a separately installed Codex CLI. A CLI found inside the Codex desktop application is a best-effort fallback only; no Codex binary is copied, bundled, or redistributed.
- The current reward and punishment flow does not inject text into, interrupt, or modify the active Codex task.
- The transparent interaction layer is positioned only after a visible Codex desktop window has been identified.
- Diary generation runs through non-interactive Codex CLI execution in an ephemeral session with a `read-only` sandbox.
- The diary process runs from the VibeKarma data directory rather than the user's project workspace.
- Settings, feedback events, and generated diaries are stored locally. During diary generation, any enabled chat context, feedback reason, the times, types and optional reasons of up to three preceding writing-mode feedback events within 24 hours, excerpts from up to three recent AI diaries, and up to one related past feedback reason are provided to the user's configured Codex CLI / Provider, which may process them remotely. VibeKarma does not upload these materials to a separate VibeKarma service.
- Disabling chat reading stops both window text and local-session access and clears cached chat text for retries. Diary writing can still use feedback and diary history. Legacy local-only preferences require explicit activation of diary writing, with chat reading initially disabled.
- The macOS and Windows local-session reader is enabled by default when no preference has been saved. It checks the window title, page title and sidebar against the read-only Codex thread index. It reads a bounded portion of one matching session log at feedback time. Up to five user/assistant exchanges, including off-screen text, can be sent to the configured provider. The UI receives an opaque comparison token. Raw context stays in memory for same-process retries. A changed match suppresses chat context.
- On macOS, reading window text requires Accessibility permission. Missing permission or a failed read is reported and falls back to the feedback reason and recent diaries. The reader skips draft input fields and secure fields, matches the selected window, and limits traversal and communication time.
- Diary failure diagnostics filter out matching lines of echoed input. The interface masks common credential formats and home directory prefixes in repair text. Review any remaining error details and file names before sharing them publicly.

## Local data

VibeKarma stores settings, JSONL event logs, and a SQLite diary database. Both platforms use the per-user application data directory. Windows imports diaries, event logs and chat and diary preferences from `D:\VibeKarmaData` once. It preserves the original files and excludes executable paths, configuration directories and environment overrides from the shared drive. `VIBEKARMA_DATA_DIR` overrides this location and skips migration.

SQLite stores a search index of generated diaries and pending jobs with the original feedback and selected diary excerpts. Captured window text stays in memory for same-session retries. Local-only entries are excluded from both the index and generation prompts. The diary memory reset excludes prior events and diaries from future recall. It preserves the original diaries, links, feedback logs, and search index. It cannot retract prompts already sent to a provider.

Local databases, logs, environment files, temporary browser profiles, generated previews, SSH keys, signing credentials, and API keys must not be committed to the repository.

## Release signing

The installer build remaps Rust source paths to remove local build directories. Release startup checks scan the packaged executable for the runner's home directory. CI uploads a structured startup report and keeps raw startup logs on the runner.

Development builds use ad hoc signing. The Mac release pipeline requires a Developer ID Application identity, timestamped signatures and Apple notarization tickets for both the app and DMG on both architectures. Windows installers are unsigned. The Tauri updater separately verifies the artifact and its signed version using a pinned public key. Keep the update signing key outside the repository on the signing Mac with an encrypted backup. Any future CI signing must use the release platform's encrypted secret store.

By default the desktop client checks GitHub for a stable release once every 24 hours, including in local diary mode. This can be disabled under Settings → About. Update requests send no diary content, chat, CLI credentials or local paths. Downloads require confirmation. Only the main window can request updates and the native code checks the requested version and platform URL before downloading. See [update distribution](docs/UPDATER.md).
