# Prompt Enhancer for OMP

Review a clearer version of a prompt **before** you send it. If a detail is missing, fill it in alongside the suggestion instead of starting over. Clear prompts pass through unchanged.

![OMP reviewing a suggested prompt with a field for the missing detail](https://raw.githubusercontent.com/sharifhh/omp-prompt-enhancer/main/assets/review.png)

## Install

Install from [npm](https://www.npmjs.com/package/omp-prompt-enhancer) using the [Oh My Pi](https://github.com/can1357/oh-my-pi) CLI (tested with OMP 19.8.6). No npm account is needed.

```sh
omp plugin install omp-prompt-enhancer
```

Alternatively, install through the OMP marketplace **instead of npm**:

```sh
omp plugin marketplace add sharifhh/omp-prompt-enhancer
omp plugin install omp-prompt-enhancer@sharifhh
```

Restart OMP. If you already have the old `@sharifhh/omp-prompt-enhancer` development link, save your plugin settings and remove that link before installing. Don't load two copies. Your custom prompt and review history stay in your OMP profile.

## First run

1. Run `/enhance setup` to check the model selections locally. This doesn't call the providers or verify credentials.
2. In `/model` → **Roles**, choose a native judgment model for `judge` (for example TypeSafe Jev). A regular chat model cannot act as the judge. Choose a chat model for `enhancer`, or use the `smol` fallback. Connect your providers in OMP. The plugin is free; model calls may cost money.
3. Run `/enhance manual`. Type `Compare those two options for local storage.` in a fresh session and press **Alt+J**. If asked which options, enter `SQLite and JSON`. Press **Tab** to move between fields, then **Submit** to put the result in the editor. **Enter in the editor** sends it.

Press **Esc** twice in the form to return to your original. After applying a suggestion, **Alt+J** restores the original while the staged draft is unchanged.

## Choose how it runs

| Session command | What happens |
| --- | --- |
| `/enhance review` (default) | Enter checks eligible drafts. Review changes before sending. Clear drafts send immediately. |
| `/enhance manual` | Enter sends normally. Only Alt+J asks for a review. |
| `/enhance automatic` | Sends a rewrite if a second judgment finds the same scope and permissions. Ambiguity or a flagged change opens review. This check can make mistakes. |

Use `/settings` → **Plugins** → **omp-prompt-enhancer** for persistent defaults, model overrides, context, learning and timeout. `/enhance prompt` edits the rewrite instructions. `/enhance learning` shows or resets local preferences. `/enhance recover` retrieves a held original if you started a newer draft while waiting.

## Privacy

- Eligible drafts and up to **four recent messages** by default go to your configured judge, and to the editor when needed. Automatic mode also sends the proposed rewrite to the judge. Set **context** to `0` to exclude conversation history. Provider retention policies apply.
- The plugin skips commands, image submissions, fenced code, drafts over 6,000 characters and some credential-like text. These filters are not a guarantee. Do not put secrets in prompts. Use manual mode to decide when to invoke the enhancer; OMP still sends ordinary submissions to your agent.
- Learning stores outcomes and length/list preferences, not draft text, in `prompt-enhancer/learning.db` under the active agent directory. Custom instructions are stored beside it in `prompt.md` and sent to the editor. This is separate from OMP's own conversation history.

## Update or remove

**npm:** Run `omp plugin upgrade omp-prompt-enhancer` to update or `omp plugin uninstall omp-prompt-enhancer` to remove the plugin.

**Marketplace:** To update, run:

```sh
omp plugin marketplace update sharifhh
omp plugin upgrade omp-prompt-enhancer@sharifhh
```

To remove the marketplace installation, run `omp plugin uninstall omp-prompt-enhancer@sharifhh`.

Restart OMP after updating or removing the plugin.

[MIT licensed](LICENSE) · [Releases](https://github.com/sharifhh/omp-prompt-enhancer/releases) · [Report a bug](https://github.com/sharifhh/omp-prompt-enhancer/issues)
