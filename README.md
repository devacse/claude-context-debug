# Claude context debugger

**See what fills Claude Code's context, what it costs, and cut what you don't need.**

Claude Code loads your skills, servers, agents, plugins and `CLAUDE.md` files before you type a word, and sends them again with every request. Much of that may belong to another project. This tool shows you what is there, finds what a folder never uses, and switches it off for that folder only.

It runs on your computer and opens the conversations you already have. No API key, no proxy, no packages to install.

![A conversation at a request where the cache was lost](docs/screenshot.png)

## Start

You need [Node.js](https://nodejs.org) 20 or later. Then:

    git clone https://github.com/devacse/claude-context-debug.git
    cd claude-context-debug
    node server.mjs

Open http://127.0.0.1:4477. To look around with made-up conversations first:

    node server.mjs --demo

## What you can do

| You want to know or do | Where |
|---|---|
| What is in the context right now, item by item | **Composition** |
| Why a request suddenly cost so much more | **Compare**, and **Problems** for a ranked list with fixes |
| Which skills and servers load in a folder without being used | Click the folder's name in the conversation list |
| Keep a skill only in the projects it is for | **All folders** |
| Shorten a `CLAUDE.md` file | The folder's page, under its instruction files |
| See full requests and responses as they happen | **Live capture** |
| Remove or change something in a conversation | **Composition**: changes save by themselves, then continue from the smaller version (experimental) |

## Stop loading skills where you don't use them

![Skills and plugins across all folders, with the folders each one is for](docs/everywhere.png)

1. Choose **By folder** above the conversation list, then **All folders**.
2. Check what is ticked. An item is ticked when its own description names a project, or when at least 3 conversations used it, all in one project.
3. Click **Keep only there**, look at the exact lines that will change, and click **Apply**.

The skill stays installed and leaves the startup list in every other folder. **Undo** takes the change back.

A single folder has its own page too, which also covers servers, agents and built-in tools:

![A folder's page: what loads there without being used there](docs/folder.png)

In one test setup, switching off everything a folder did not use cut the start of a conversation by about 13,500 tokens. Yours will differ, and whether Claude works as well with fewer skills and tools has not been measured.

## Find out why the cache was lost

![Two requests compared: nothing changed, but the cache had expired](docs/compare.png)

Claude reads the unchanged start of a conversation from a cache, which costs far less than processing it again. When that cache is lost, you pay for everything again. Press `[` to jump to the last time it happened, then `C` to see the cause: a long break, a model switch, a compaction, or something that changed.

## Watch live traffic

Press **Live capture**, then **Start capture**. Every request and response is saved in full and listed as it arrives, also from conversations that are already running. It covers all your Claude Code conversations and goes on until you press **Stop** or close the tool with `Ctrl+C`. Closing the browser tab does not end it.

## Your data

- The page is only reachable from your own computer, and conversations are only read. Editing one makes a copy.
- Settings and `CLAUDE.md` files change only when you approve it, after seeing what will change.
- Nothing is sent anywhere, with one exception: **Ask Claude for a tighter version** sends that one instruction file to Claude when you click it.
- Edited copies and captured traffic can contain secrets. They are in `~/.claude-context-debug`; delete them when you are done.

Please never attach real conversations to an issue. Use `--demo` for screenshots.

## Good to know

- **Built for Claude Code 2.1.358.** It reads Claude Code's internal files, which can change with any update.
- **Totals are exact, sizes of single items are estimates.** Costs use API list prices. On a subscription, read them as relative weight.
- **"Not used" means not used in the last 30 days** of recorded conversations.
- **Editing a conversation is experimental.** It worked in a small test, and has not been tried on long ones.

[How it works, in detail](docs/details.md) explains each part, what was tested and what was not.

## Shortcuts

| Key | |
|---|---|
| `←` `→` | Previous or next request |
| `[` `]` | Previous or next lost cache or compaction |
| `↑` `↓` | Move through the items |
| `C` | Compare with the previous request |
| `X` | Remove the selected item, or keep it again |
| `/` | Filter items |
| `B` | Show or hide the conversation list |
| `Ctrl K` | Open another conversation |

## Options

| Option | Default | |
|---|---|---|
| `--port`, `PORT` | 4477 | Port to listen on |
| `--demo` | off | Use made-up sessions |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Where Claude Code keeps its data |
| `CONTEXT_DEBUG_DATA` | `~/.claude-context-debug` | Where this tool keeps its own files |

## Contributing

Running the tool and `npm test` need no packages. To change the page, run `npm install`, then `npm run dev` next to a running `node server.mjs`. Run `npm run build` before you commit, because the built page is part of the repository.

- `lib/session.mjs` reads session files
- `lib/profile.mjs` works out cost over time and causes
- `lib/analyze.mjs` handles startup size, the context view and the judgement on each item
- `lib/usage.mjs` and `lib/usage-worker.mjs` scan the last 30 days in the background, per folder
- `lib/project.mjs` builds a folder's page and the page across all folders; `lib/plan.mjs` works out the file changes
- `lib/fix.mjs` and `lib/settings.mjs` turn a choice into settings steps that can be taken back one by one
- `lib/json-edit.mjs` edits JSON without touching the rest, `lib/changes.mjs` writes with a copy and undo, `lib/git.mjs` asks whether git ignores a file
- `lib/instructions.mjs` and `lib/tighten.mjs` review CLAUDE.md files and ask Claude for a shorter one
- `lib/sources.mjs` finds where a skill, agent, server or plugin comes from
- `lib/diff.mjs` compares two requests
- `lib/edit.mjs` writes edited copies
- `lib/capture.mjs` switches live capture on and off and reads what was saved
- `web/` is the page: React, Tailwind CSS and Radix in the style of shadcn/ui
- `public/` is the built page. Do not edit it by hand

## Licence

MIT. This is an independent project, not made or endorsed by Anthropic.
