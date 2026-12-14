# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the version follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.2] - 2026-12-14

### Changed

- Every quota figure now carries the ten-cell bar, in the footer and in the panel
  rows: coloured when the terminal takes colours, plain cells under `NO_COLOR`
  or `TERM=dumb`, so the columns never shift. The `Quota bar` setting is gone.
- The quota and token panels no longer size themselves and drop their spacer rows.

### Fixed

- The quota and token panels print their lines as a notice when there is no TUI
  (`-p`, RPC) instead of returning silently.

## [0.1.1] - 2026-12-10

### Added

- The quota footer is re-applied once a minute while a session is open, so its countdown moves even when no turn ends; the numbers refresh only when the cache expires, at session start, on a model change, or when a setting is edited.

## [0.1.0] - 2026-12-03

### Added

- MiniMax providers for China and international endpoints on the OpenAI Responses API, with login, model catalog refresh and configurable 512K/1M context.
- Coding Plan quota footer and panel, `/minimax-tokens`, and `/minimax-settings`.
- Server-side `web_search` with citations, media understanding, and image, video and speech generation tools.
