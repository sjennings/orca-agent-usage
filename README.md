# Agent Usage for Orca

An [Orca](https://github.com/stablyai/orca) plugin that shows which of your AI subscriptions will run out first, and which projects used them up.

It is a port of [Agent Usage](https://github.com/stefanoginella/herdr-powertools/tree/main/packages/agent-usage) from Stefano Ginella's Herdr Power Tools. The quota percentages come from [`model-runway`](https://github.com/sjennings/model-runway), a command-line tool that runs on your computer. The token counts come from the session files your agents already write.

![The dashboard: forecasts for three subscriptions, a ruler for each limit, charts, and a week of tokens by project, session and model](docs/dashboard.png)

*The pictures show invented projects and figures.*

## What it shows

<img src="docs/panel.png" alt="The sidebar panel: one limit for each subscription, then a week of tokens by project" width="300" align="right">

The **status bar** shows your most urgent limit, such as "Codex week 63%, dry Thu ~22:30". Point at it to see the others, or click it to open the dashboard.

The **sidebar panel** shows the most urgent limit of each subscription. Below that are the projects, sessions and models for the time range you pick.

The **dashboard** fills the main pane. Open it with `Cmd+Shift+U` (`Ctrl+Shift+U` on Windows and Linux) or "Agent Usage: Open dashboard" in the command palette. From top to bottom, it has:

- A forecast for the three most urgent subscriptions. Each says when the subscription runs dry or what percentage it will end on, and how much you can use a day and still reach the reset.
- A ruler for each limit. The solid part is what you have used, split by project where the session files can explain it. The vertical line is where an even pace would put you now, and the hatched part is where you are heading.
- Charts of the weekly and monthly limits, with the projects using them in the last hour.
- Tokens, and what they would cost at API prices, over 24 hours, 7 days, 30 days or all time. They are broken down by project, session, model and machine. Click a project to see only that one.
- A calendar of the year.

<br clear="right">

| Key | Does |
| --- | --- |
| `1` `2` `3` `4` | Show 24 hours, 7 days, 30 days or all time |
| `R` | Refresh |
| `H` | Replace names with made-up ones, for a screenshot |
| `Esc` | Close settings, or clear the project filter |

## Install

You need:

- Orca 1.4.300 or later.
- [`model-runway`](https://github.com/sjennings/model-runway#installation), set up with your accounts. Run `model-runway --json --full` to check that it lists them.

Node 18 or later is used if you have it. Otherwise the plugin uses the one inside Orca. The plugin has only been run on macOS so far.

```sh
git clone https://github.com/sjennings/orca-agent-usage.git
orca plugin install ./orca-agent-usage/plugin
```

The first time, Orca stops and lists the access the plugin asks for, then prints the command that approves it. This is what each kind of access is for:

| Access | Used for |
| --- | --- |
| Its own Node.js process, running as you | Running `model-runway`, the session collector, `git` and, if you add other machines, `ssh` |
| Read workspaces | Matching projects to workspaces, and counting the agents at work |
| Change workspaces | Opening the dashboard, a project or an agent's terminal. Orca's permission also covers renaming and hiding workspaces, which the plugin never does |
| Agent status | Keeping the "working" count current |
| Its own storage | Your settings |

## Settings

Click the sliders button in the panel or the dashboard.

- **Subscriptions**: hide a limit, or give the path of `model-runway`.
- **Collection**: choose which agents to read, turn off dev containers, or add other machines. Simple mode shows limits only and reads no session files.
- **Models**: count a model as another vendor's, and set its price.
- **Forecast**: enter the hours you work. Weekly and monthly forecasts count only those hours.

Other machines are read over SSH. Each host must let you in without a password and have Node 18 or later. The plugin copies its collector to `~/.cache/herdr-agent-usage` there.

## How often it reads

It reads limits every 5 minutes. `model-runway` contacts your providers only if its own cache is more than 4 minutes old, or 30 seconds when you refresh by hand.

It reads session files only while the panel or the dashboard is open: every 5 minutes, or every 2 minutes while an agent is working.

## Your data

The plugin has no server and sends no usage data anywhere. `model-runway` contacts your providers with the credentials it already has, and the plugin never sees those credentials.

| Where | What is kept there |
| --- | --- |
| `~/.local/state/orca-agent-usage/` | Limit readings, the last results and daily token totals, including project paths and the titles of your biggest sessions |
| Orca's plugin storage | Your settings |
| `dashboard.agentusage` in a workspace | Nothing. Orca's main pane can only show files, so the dashboard needs one to open |

When it creates `dashboard.agentusage`, the plugin also adds `*.agentusage` to that repository's `.git/info/exclude`, so Git does not list the file. You can delete the file at any time.

If you used the Herdr plugin, its daily totals are copied once from `~/.local/state/herdr-usage/history.json`. The original file is not changed.

## Differences from the Herdr plugin

- All limits come from `model-runway`, so the plugin has no accounts to link and no online checks to turn on. It draws every limit that `model-runway` reports with a percentage and a window. Providers that report only a credit balance are listed in Settings.
- `model-runway` does not keep past readings, so the plugin starts recording them when you install it. For a limit your session files cannot explain, the chart draws a straight line up to the first reading and says when readings began.
- The dashboard needs a workspace on this computer. The sidebar panel works anywhere.
- Copilot is counted in requests, not in AI Credits.
- The collector reads Claude Code, Codex, GitHub Copilot CLI, OpenCode and Antigravity CLI. Other agents appear only in totals copied from Herdr, as "Other models".

## Troubleshooting

| Problem | What to do |
| --- | --- |
| "model-runway was not found" | Orca has a short `PATH` when you start it from the Dock. The plugin also looks where mise, Homebrew and Volta put programs. If yours is somewhere else, give its full path in Settings |
| A provider is missing | Check that `model-runway --json --full` reports it with a percentage and a window |
| A warning about Docker | Turn off dev containers in Settings |
| Anything else | Find the plugin's key with `orca plugin list`, then run `orca plugin logs <key>` |

## Development

Load the plugin from your clone, and Orca reloads it each time you save a file:

```sh
orca plugin dev load ./plugin
```

Run the type check, the tests and Orca's own checks:

```sh
cd plugin
npm install
npm run verify
```

There is no build step. The tests use a stand-in `model-runway` and `ssh` and a temporary home folder, so they do not touch your accounts or sessions.

| Path | What it does |
| --- | --- |
| `plugin/src/worker.ts` | Answers the views |
| `plugin/src/service.ts` | Decides what to read, and when |
| `plugin/src/limits/` | Turns `model-runway` reports into forecasts |
| `plugin/src/usage.ts` | Adds up the sessions |
| `plugin/ui/` | Draws the panel and the dashboard |
| `plugin/src/vendor/agent-usage/` | Unmodified files from the Herdr plugin: the collector, the pace calculations and the prices |

To update the vendored files, copy the new versions over them and change the commit in `plugin/NOTICE`.

## License

Apache-2.0. The original Agent Usage is copyright 2026 Stefano Ginella. See [LICENSE](plugin/LICENSE) and [NOTICE](plugin/NOTICE).
