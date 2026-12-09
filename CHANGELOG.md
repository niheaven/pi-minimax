# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the version follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-10

### Added

- The quota footer is re-applied once a minute while a session is open, so its countdown moves even when no turn ends; the numbers refresh only when the cache expires, at session start, on a model change, or when a setting is edited.

## [0.1.0] - 2026-12-03

### Added

- MiniMax providers for China and international endpoints on the OpenAI Responses API, with login, model catalog refresh and configurable 512K/1M context.
- Coding Plan quota footer and panel, `/minimax-tokens`, and `/minimax-settings`.
- Server-side `web_search` with citations, media understanding, and image, video and speech generation tools.
