# Agent Usage for Orca

See which subscription runs out first, and where your tokens went.

This is an [Orca](https://github.com/stablyai/orca) port of [Agent Usage](https://github.com/stefanoginella/herdr-powertools/tree/main/packages/agent-usage) from Herdr Power Tools. Quota percentages come from the `model-runway` command on your computer. Token counts come from your agents' own session files.

## What you get

**Status bar.** The most urgent limit, such as "Kimi month 90%, dry Fri ~15:00". Point at it for all limits, click it for the dashboard.

**Sidebar panel.** Each subscription's most urgent limit, then projects, sessions and models for the range you pick.

**Dashboard** (`Cmd+Shift+U` or `Ctrl+Shift+U`, or "Agent Usage: Open dashboard" in the command palette):

- A forecast for the three most urgent subscriptions: when each runs dry, or what it is heading for, and the daily rate that would last.
- A ruler per limit: what is used, split by project where session files can tell, where you would be at an even pace, and where you are heading.
- A chart per weekly or monthly limit, with your active hours and what is burning now.
- 24 hours, 7 days, 30 days or everything: tokens, API-price estimate, projects, biggest sessions, models and machines. Click a project to see only that one.
- A calendar of the year.

| Key | Does |
| --- | --- |
| `1` `2` `3` `4` | 24 hours, 7 days, 30 days, all |
| `R` | Refresh |
| `H` | Hide names, for a screenshot |
| `Esc` | Close settings, or clear the project filter |

## Install

You need Orca 1.4.300 or later and `model-runway`, set up with your accounts. `model-runway --json --full` should list them. Node 18 or later is used when you have it, and Orca's own otherwise.

To install a copy, export the committed files without `node_modules`:

```sh
rm -rf ~/.cache/orca-agent-usage && mkdir -p ~/.cache/orca-agent-usage
git archive HEAD:plugin | tar -x -C ~/.cache/orca-agent-usage
orca plugin install ~/.cache/orca-agent-usage
```

To run it from this folder and reload it on every save:

```sh
orca plugin dev load ./plugin
```

Either command stops the first time, lists the access the plugin asks for, and prints the command that approves it.

| Access | Used for |
| --- | --- |
| Its own Node.js process, as you | Running `model-runway`, the session collector, `git` and, if you add machines, `ssh` |
| Read workspaces | Matching projects to workspaces, and counting agents at work |
| Change workspaces | Opening the dashboard, a project or an agent's terminal. Orca's permission also covers renaming and hiding workspaces, which the plugin never does |
| Agent status | Updating the "working" count |
| Its own storage | Your settings |

## Settings

The sliders button in the panel or the dashboard.

- **Subscriptions**: hide a limit, or give the path of `model-runway`.
- **Collection**: simple mode (limits only, no session file is read), which agents to read, dev containers, and other machines over SSH.
- **Models**: count a model as another vendor's, and set its price.
- **Forecast**: the hours you work. Weekly and monthly forecasts count only those.

An SSH host must let you in without a password and have Node 18 or later. The collector is copied to `~/.cache/herdr-agent-usage` there.

## How often it reads

Limits are read every 5 minutes. `model-runway` answers from its own cache when that is under 4 minutes old. Session files are read only while the panel or the dashboard is open: every 5 minutes, or every 2 while an agent works.

## Your data

The plugin sends nothing anywhere itself. `model-runway` contacts your providers with the credentials it already has, and the plugin never sees those.

| Where | What |
| --- | --- |
| `~/.local/state/orca-agent-usage/` | Limit readings, the last results, and daily token totals. Includes project paths and the titles of your biggest sessions |
| Orca's plugin storage | Settings |
| `dashboard.agentusage` in a workspace | An empty file, because Orca's central pane can only show files. `*.agentusage` is added to that repository's `.git/info/exclude`, so Git never lists it. Delete it whenever you like |

If you used the Herdr plugin, its daily totals are copied once from `~/.local/state/herdr-usage/history.json`. The original is not changed.

## Differences from the Herdr plugin

- Limits come only from `model-runway`, so there are no account links or online checks to set up. Every provider it reports a window for is shown. Providers with only a credit balance are listed in Settings.
- `model-runway` keeps no history. For limits your session files cannot explain, the chart is a straight line up to the first reading and says when readings began. Earlier weeks fill in as they pass.
- The dashboard needs a workspace on this computer. The sidebar panel works anywhere.
- Copilot is counted in requests, not in AI Credits.
- Agents the collector does not know appear as "Other models", and only through totals copied from Herdr.

## When something is missing

- **"model-runway was not found"**: Orca started from the Dock has a short `PATH`. The plugin also looks where mise, Homebrew and Volta put programs. Otherwise give the full path in Settings.
- **A provider is missing**: see whether `model-runway --json --full` reports it with a percentage and a window.
- **Docker warnings**: turn off dev containers in Settings.
- **Anything else**: `orca plugin logs local.agent-usage`.

## Development

```sh
cd plugin
npm install
npm run verify   # types, typecheck, tests, check, validate
```

There is no build step. `src/worker.ts` answers the views, `src/service.ts` decides what to read and when, `src/limits/` turns `model-runway` reports into forecasts, `src/usage.ts` sums sessions, and `ui/` draws. Tests use a stand-in `model-runway` and `ssh` and a temporary home folder.

`src/vendor/agent-usage/` holds unmodified upstream files: the collector, the pace maths and the prices. To update them, copy the new versions over and change the commit in `plugin/NOTICE`.

## License

Apache-2.0. The original is copyright 2026 Stefano Ginella; see [NOTICE](plugin/NOTICE).
