# pi-minimax

MiniMax provider for [pi](https://github.com/earendil-works/pi).

It reuses pi's own `minimax` and `minimax-cn` provider ids and drives the OpenAI Responses wire, which carries interleaved thinking, function calls and MiniMax's server-side tools. Beyond plain chat it adds `/login` for either platform, the live model catalog, Coding Plan quota, server-side `web_search`, media understanding, and image, video and speech generation.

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

Each login asks for the API key and checks it with `GET /v1/models` on that platform. The key is stored in pi's `~/.pi/agent/auth.json` under the provider id. A key from one platform is rejected by the other, so pick the matching entry. On startup the stored credential is published into `MINIMAX_API_KEY` / `MINIMAX_CN_API_KEY` before the provider registers, so pi resolves the same key for requests and catalog refresh. A key already present in the environment always wins; without a login nothing is written.

Without a login, pi's built-in environment keys still work:

| Variable             | Provider     |
| -------------------- | ------------ |
| `MINIMAX_API_KEY`    | `minimax`    |
| `MINIMAX_CN_API_KEY` | `minimax-cn` |

## Models

The static catalog covers the documented chat models, and `pi update --models` overlays the platform's live `GET /v1/models` list. Output caps were probed against the live API:

| Model                | Context | Max output | Thinking               |
| -------------------- | ------- | ---------- | ---------------------- |
| `MiniMax-M4`         | 512K/1M | 256k       | always on, `low`…`max` |
| `MiniMax-M3.1-Flash` | 512K/1M | 512k       | always on, `low`…`max` |
| `MiniMax-M3`         | 512K/1M | 512k       | can switch off         |

The 1M models operate at 512K by default, which is MiniMax's recommendation (and the cheaper pricing tier); `/minimax-settings` switches them to the full 1M window.

All three models also accept video input on the Responses wire; pi's model schema carries text and images only, so video goes through the `minimax_media` tool rather than a chat attachment.

The static table is authoritative: retired ids from the live `GET /v1/models` list (for example `MiniMax-M2`, which answers 404), non-chat ids, and the models pi ships for these provider ids are all filtered out.

M4 and M3.1-Flash reject `effort: "none"`, so pi's `off` level is disabled for them and omitting the field lets MiniMax default to `max`. M4 pricing is not published yet, so its cost shows as zero in `/cost`.

## Tools

- **Function tools** — pi's own tools (read, bash, edit, …) run through the Responses `function` tool loop. Reasoning items come back with `encrypted_content`, and pi replays them so interleaved thinking survives across tool rounds.
- **`web_search`** — MiniMax executes it server-side inside one request. Every chat request declares it unless the request already does. With `web_search_call`s in the stream, the extension copies their sources and the message's `annotations` into a `Sources:` block at the end of the answer. Turn it off with `/minimax-settings` or `MINIMAX_WEB_SEARCH=off`.
- **`minimax_media`** — asks MiniMax about a local image or video on the Responses wire. Images up to 10 MB and videos up to 45 MB go inline; a larger video is uploaded through the Files API (`video_understanding`, 512 MB, kept 7 days) and referenced as `mm_file://{file_id}`. It supports `detail` (`low`/`default`/`high`), `fps` and `maxLongSidePixel`.

MiniMax only executes `web_search` as a server tool; its `code_interpreter` emits a text block instead of running, so it is not declared.

### Generation tools

| Tool                     | Model                                            | Notes                                                                              |
| ------------------------ | ------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `minimax_image_generate` | `MiniMax-H3-Image`, `MiniMax-H3-Image-Highspeed` | text-to-image or edit with 1-16 reference images; `size` or `aspectRatio` + `area` |
| `minimax_video_generate` | `auto` → `MiniMax-Hailuo-2.3`, or `MiniMax-H3`   | Hailuo 6/10s at 768P, 6s at 1080P; H3 4-15s at 768P/2K and needs the video add-on  |
| `minimax_text_to_speech` | `speech-2.8-hd` (default)                        | sync T2A v2, under 10000 characters                                                |
| `minimax_speech_to_text` | `asr-1.0`                                        | json, verbose_json, srt or vtt                                                     |

Generated files are written to `~/.pi/agent/minimax-media` and the tool returns the saved paths. Video is an async MiniMax task; the tool polls it and downloads the result, so one call can take several minutes. On the plan used for testing, H3-Image, Hailuo 2.3, `speech-2.8-hd` and `asr-1.0` work; `MiniMax-H3` video returns HTTP 402 because that plan has no video add-on.

The video model default is `auto`: when the Coding Plan quota reports an H3 bucket, H3 is used; otherwise it stays on Hailuo 2.3. `/minimax-settings` pins a model explicitly, and the same menu selects the image model, image size, video resolution and speech model.

## Quota

`/minimax-quota` reads the Coding Plan usage API for the provider of the current model:

- International: `GET https://api.minimax.io/v1/api/openplatform/coding_plan/remains`
- China: `GET https://api.minimax.cn/v1/token_plan/remains`

The two platforms report the same 5-hour and weekly windows with opposite count semantics: China reports used requests, international reports remaining ones. Both are normalized to "used / limit".

The footer shows the windows you pick in `/minimax-settings`: `1` for the 5-hour window, `2` for 5-hour plus weekly, `all` for every window the plan reports. The used/limit counts and the weekly reset time are in the `/minimax-quota` panel. `/minimax-quota refresh` bypasses the cache. Quota is read with the stored API key, so it needs a login or one of the environment keys above.

The footer is re-applied once a minute while a session is open, so its countdown moves even when no turn ends; the numbers themselves refresh only when the cache expires, at session start, on a model change, or when a setting is edited.

`/minimax-quota` opens a panel with one row per window: a gauge, a colored bar, the remaining percentage, the used/limit counts and the reset countdown. The panel is the plain titled box every other command opens — no centred overlay. The bar has no switch: it is drawn everywhere, and a terminal without colours gets the same cells unescaped.

## Commands

| Command                  | Purpose                                    |
| ------------------------ | ------------------------------------------ |
| `/minimax-quota`         | Show Coding Plan quota                     |
| `/minimax-quota refresh` | Bypass the quota cache                     |
| `/minimax-tokens`        | Context, last response usage, tool counts  |
| `/minimax-settings`      | Quota, models, tools, context              |

## Settings

`/minimax-settings` edits `~/.pi/agent/minimax-config.json` without a restart:

```json
{
    "quota": {
        "show": true,
        "windows": 1,
        "refreshMinutes": 5
    },
    "webSearch": true,
    "media": true,
    "generation": true,
    "context": "512k",
    "imageModel": "MiniMax-H3-Image",
    "imageSize": "auto",
    "videoModel": "auto",
    "videoResolution": "auto",
    "speechModel": "speech-2.8-hd",
    "modelSyncHours": 6
}
```

## Limitations

- Only the three current chat models are registered; the live catalog still lists retired ids, which are filtered out.
- File listing, retrieval and deletion are not exposed as tools; the Files API is used only for oversized media uploads.
- Image generation returns `url` links that the tool downloads immediately (they expire after 24 hours); `b64_json` and streaming are not exposed.
- Prompt caching is automatic on MiniMax; pi's explicit cache-retention fields are not sent.
- Structured output is not enforced: MiniMax accepts `text.format` with a JSON schema but returns free text (probed against `MiniMax-M4`, which answered `"Apple."` for a schema with one string field), so there is no JSON-only tool.
- MiniMax has no `web_extractor`; the server-side `web_search` performs the fetch itself, so no separate `web_fetch` tool is offered.

## Development

```bash
npm install
npm run typecheck
npm test
```

## License

MIT. See [LICENSE](LICENSE).
