# pi-minimax

MiniMax provider for [pi](https://github.com/earendil-works/pi).

It reuses pi's own `minimax` and `minimax-cn` provider ids and drives the OpenAI Responses wire, which carries interleaved thinking, function calls and MiniMax's server-side tools. Beyond plain chat it adds `/login` for either platform, the live model catalog, Coding Plan quota, server-side `web_search`, and a local `minimax_media` tool for images and video.

| Provider id  | Platform      | Responses endpoint          |
| ------------ | ------------- | --------------------------- |
| `minimax`    | International | `https://api.minimax.io/v1` |
| `minimax-cn` | China         | `https://api.minimax.cn/v1` |

## Requirements

- pi 1.7 or newer
- Node.js 24 or newer
- A MiniMax API key or Coding Plan subscription key

## Install

```bash
pi install git:github.com/niheaven/pi-minimax
```

Run a checkout without installing it:

```bash
pi -ne -e ./extensions/index.ts
```

## Login

```text
/login minimax      # international platform
/login minimax-cn   # China platform
```

Each login asks for the API key and checks it with `GET /v1/models` on that platform. The key is stored in pi's `~/.pi/agent/auth.json` under the provider id. A key from one platform is rejected by the other, so pick the matching entry.

Without a login, pi's built-in environment keys still work:

| Variable             | Provider     |
| -------------------- | ------------ |
| `MINIMAX_API_KEY`    | `minimax`    |
| `MINIMAX_CN_API_KEY` | `minimax-cn` |

## Models

The static catalog covers the documented chat models, and `pi update --models` overlays the platform's live `GET /v1/models` list. Output caps were probed against the live API:

| Model                   | Context | Max output | Thinking               |
| ----------------------- | ------- | ---------- | ---------------------- |
| `MiniMax-M4`            | 512K/1M | 256k       | always on, `low`…`max` |
| `MiniMax-M3.1-Flash`    | 512K/1M | 512k       | always on, `low`…`max` |
| `MiniMax-M3`            | 512K/1M | 512k       | can switch off         |

The 1M models operate at 512K by default, which is MiniMax's recommendation (and the cheaper pricing tier); `/minimax-settings` switches them to the full 1M window. The live `GET /v1/models` list still carries retired ids (for example `MiniMax-M2`, which answers 404) and non-chat ids; the overlay keeps only the three current models above. M4 and M3.1-Flash reject `effort: "none"`, so pi's `off` level is disabled for them and omitting the field lets MiniMax default to `max`. M4 pricing is not published yet, so its cost shows as zero in `/cost`.

## Tools

- **Function tools** — pi's own tools (read, bash, edit, …) run through the Responses `function` tool loop. Reasoning items come back with `encrypted_content`, and pi replays them so interleaved thinking survives across tool rounds.
- **`web_search`** — MiniMax executes it server-side inside one request. Every chat request declares it unless the request already does. With `web_search_call`s in the stream, the extension copies their sources and the message's `annotations` into a `Sources:` block at the end of the answer. Turn it off with `/minimax-settings` or `MINIMAX_WEB_SEARCH=off`.
- **`minimax_media`** — asks MiniMax about a local image or video on the Responses wire. Images up to 10 MB and videos up to 45 MB go inline; a larger video is uploaded through the Files API (`video_understanding`, 512 MB, kept 7 days) and referenced as `mm_file://{file_id}`. It supports `detail` (`low`/`default`/`high`), `fps` and `maxLongSidePixel`.

MiniMax only executes `web_search` as a server tool; its `code_interpreter` emits a text block instead of running, so it is not declared.

## Quota

`/minimax-quota` reads the Coding Plan usage API for the provider of the current model:

- International: `GET https://api.minimax.io/v1/api/openplatform/coding_plan/remains`
- China: `GET https://api.minimax.cn/v1/token_plan/remains`

The two platforms report the same 5-hour and weekly windows with opposite count semantics: China reports used requests, international reports remaining ones. Both are normalized to "used / limit".

The footer shows the windows that remain, with the reset countdown of the first one. `/minimax-quota refresh` bypasses the cache. Quota is read with the stored API key, so it needs a login or one of the environment keys above.

## Commands

| Command                  | Purpose                          |
| ------------------------ | -------------------------------- |
| `/minimax-quota`         | Show Coding Plan quota           |
| `/minimax-quota refresh` | Bypass the quota cache           |
| `/minimax-settings`      | Quota, tools, context            |

## Settings

`/minimax-settings` edits `~/.pi/agent/minimax-config.json` without a restart:

```json
{
  "quota": {
    "show": true,
    "windows": 2,
    "refreshMinutes": 5,
    "bar": false
  },
  "webSearch": true,
  "media": true,
  "context": "512k"
}
```

## Limitations

- Only chat models are registered. MiniMax also serves speech, image and video endpoints, but the docs here cover chat, media understanding and file management only, so those are not wired.
- File listing, retrieval and deletion are not exposed as tools; the Files API is used only to upload an oversized video for `minimax_media`.
- Prompt caching is automatic on MiniMax; pi's explicit cache-retention fields are not sent.

## Development

```bash
npm install
npm run typecheck
npm test
```

## License

MIT. See [LICENSE](LICENSE).
