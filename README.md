# Claude context debugger

See what fills a Claude Code session's context, what it costs, why the cache was lost, and what to cut. It also finds the skills, servers, agents and plugins that load in a folder without being used there, and switches them off for that folder only. It opens past sessions and follows running ones. There is no wrapper, proxy or API key, and nothing leaves your computer.

![The debugger at a request where the cache was lost](docs/screenshot.png)

## Start

You need Node 20 or later. There are no packages to install.

    node server.mjs

Then open http://127.0.0.1:4477. To look around with made-up sessions first:

    node server.mjs --demo

## How it works

Pick a request on the timeline, and every view follows it.

| Part | What it shows |
|---|---|
| **Views** (far left) | Composition, Compare, Problems, Requests, Setup, and Agents when a session has any |
| **Conversations** | All your sessions with a search box, as one list or by folder. Sort by last use, name or tokens used, and folders also by unused startup tokens or number of conversations. Running ones are marked Live. A folder's name opens its page |
| **Folder page** | One project folder over the last 30 days: what it cost, what loads there against what was used there, and its CLAUDE.md files |
| **All folders** | Your own skills and plugins across every folder, to keep each one only where it belongs |
| **Summary cards** (top) | Context, startup, cost, share read from cache, cache losses and compactions. Click one to open the view that explains it |
| **Timeline** (top) | The context by type at every request. Red marks are lost caches, grey marks are compactions. Drag to move through the session |
| **Composition** | Everything in the selected request as blocks sized by tokens, with the full list underneath. A green line marks what that request added |
| **Compare** | What changed between two requests, and where the cache had to stop |
| **Problems** | Where the money went, and problems ranked by cost with a fix for each |
| **Requests** | Every recorded request, with its size, cost and share read from cache |
| **Setup** | What loads before any work, and exactly which items you could leave out |
| **Details** (right) | The selected request or item in full, and why the cache was lost |

Drag the handles between panels to resize them. Sizes are kept between visits. Double-click a handle to reset it.

| Key | |
|---|---|
| `←` `→` | Previous or next request |
| `[` `]` | Previous or next lost cache or compaction |
| `↑` `↓` | Move through the items |
| `C` | Compare with the previous request |
| `X` | Remove the selected item, or keep it again |
| `/` | Filter items |
| `B` | Show or hide the conversation list |
| `Ctrl K` | Open another session |

## Find out why the cache was lost

![Two requests compared: nothing changed, but the cache had expired](docs/compare.png)

The prompt cache can only reuse a request up to the first thing that changed. **Compare** puts two requests side by side and shows:

- where the first difference is: a tool, the system prompt or a message
- how much was unchanged, and how much of that the cache actually returned
- every tool and message that was added or removed, with a line by line diff of changed tools and system prompts

If a large part was unchanged but not read from cache, the content is not the problem: look at breaks and model switches instead. **Hold as A** keeps one request fixed while you move through the others.

## Fix what loads in the wrong folder

![A folder's page: what loads there without being used there](docs/folder.png)

Skills, MCP servers, agents and plugins that you set up once load in every folder, also in folders that never use them. Each one is sent again with every request. Open a folder's page (group the conversations by folder, or click the path under a conversation's title) to see:

- **What the folder cost in the last 30 days**: conversations, tokens, cost, share read from cache, cache losses, compactions, and the usual startup size with its trend.
- **Every item that loads there**, with its size, where it comes from, and a judgement from the records: used here, for other folders (it says why), never used anywhere, or too little history to say. A skill typed as `/name` counts as use, and so does use inside a subagent.
- **A judgement that does not wait for history.** With fewer than 5 conversations in the folder, or fewer than 20 in all, "not used here" proves nothing. An item is then only called unneeded when it was clearly made for another folder: its own description or file names that folder, or it was used in at least 3 conversations and every one of them is under one folder. That folder may not be a drive root, a home folder, a folder that holds most of your projects, or a folder above this one. What ships with Claude Code is never judged this way.
- **One button to switch off what you ticked, in this folder only.** You see the exact lines that change in the folder's `.claude/settings.local.json` before anything is written. Everything else in the file stays as it is and a copy is kept. Undo takes out exactly what the change added and puts back what it replaced, so it still works after Claude Code has written to the file, for example on "always allow". You can choose the shared `.claude/settings.json` instead, which changes what loads for teammates too. If the folder is a git repository that does not ignore the personal file, the dialog says so before you apply.
- **Whether it worked.** The page keeps the predicted saving and, once the next conversation starts in that folder, shows the startup size it really had.

Nothing is deleted. A skill, agent or plugin stays installed and keeps loading in every other folder.

### Fix it once: keep it only where it belongs

![Skills and plugins across all folders, with the folders each one is for](docs/everywhere.png)

A skill made for one project should not need switching off in every other folder, one by one, and again in each new folder. **All folders**, at the top of the folder list, shows each skill of your own and each marketplace plugin with the folders it loads in, where it was used, and what it costs everywhere else. The folders to keep it in are filled in from the same evidence: where it was used, and every folder under the one it was made for, because a workspace has several folders that conversations start in. You can change them.

One approved change then hides the item in your own `~/.claude/settings.json` and switches it back on in each kept folder's `.claude/settings.local.json`. It is one change: one diff per file, written together, with one Undo. Folders you start in later no longer load the item until you add them.

This works because a folder's entry beats your own. Checked in Claude Code 2.1.358: with a skill set to `"off"` or `"user-invocable-only"` in the user settings and `"on"` in a folder, a session in that folder listed it again (145 and 153 tokens); with a plugin set to `false` in the user settings and `true` in a folder, its skill was listed again (324 tokens). Agents, tools and servers are not offered this way. They are switched off with deny rules, which add up across files, so a folder cannot take one back.

**What a setting can switch off.** Each of these was checked in Claude Code 2.1.358 by starting one session without the setting and one with it in a test folder, and comparing what the two session files say was loaded. The sizes are from one such setup; yours will differ.

| Kind | Setting written | Before | After |
|---|---|---|---|
| Your own skills, built-in skills and skills of built-in plugins | `skillOverrides: { name: "user-invocable-only" }` | 210 for one skill | 0. With `"off"`: skill list 10,291 to 9,172 for three skills, predicted 1,085 less |
| A plugin from a marketplace, with all its skills | `enabledPlugins: { "name@marketplace": false }` | skill list 10,291 | 9,197 (seven skills gone, predicted 1,039 less) |
| Your own agents | `permissions.deny: ["Agent(name)"]` | agent list 2,050 | 1,089 (three agents gone, predicted 960 less) |
| Built-in tools other than the ones Claude Code needs | `permissions.deny: ["Name"]` | tool definitions 16,996 | 13,288 (two tools gone, predicted 3,694 less) |
| Your own MCP servers and claude.ai connectors | `deniedMcpServers: [{ serverName }]` | 680 for one server | 0, and the session no longer lists the server as connected, connecting or failed |
| Long skill descriptions | `skillListingMaxDescChars: 200` | skill list 10,291 | 4,197 (predicted 6,123 less) |

A skill is written as `"user-invocable-only"`: it leaves Claude's list, which saved exactly what `"off"` saved, and it still runs when you type `/name`: in a test session a skill set this way was not in the list, and typing its name ran it. A skill you already set to `"off"` is left alone. Overrides in your own settings stayed in force next to the folder's.

A session reads the settings file of the folder it was started in, not of a folder above it, inside a git repository or not: with one skill switched off in the parent's file and another in the subfolder's, a session started in the subfolder lost only the subfolder's. Conversations are grouped by the folder they started in, so the change lands in the file those conversations read.

With all of them in one file, a session started at 27,580 tokens instead of 45,667. About 4,600 of that difference is three connectors that had finished connecting in the first session and not yet in the second, so the like-for-like saving was about 13,500 against a prediction of 11,867.

**What is not offered**, because the check failed or could not be made: single skills of a marketplace plugin (`skillOverrides` does not remove them, so they go off with their plugin), `permissions.deny` rules for skills (the skill stays listed) and for whole servers (the tool names go, the server's instructions stay), plugins whose marketplace id is not in your settings, and skills, agents and servers that belong to the folder itself or to a folder above it. A plugin was only checked with skills, not with its own agents or servers. Claude Code may describe a server you switched off as blocked by policy; that is this setting. Connectors that are still connecting when a session starts are listed without a size.

## Review CLAUDE.md

The folder page also lists every instruction file that loads there, with its size and what it cost in 30 days, and flags sections by three rules:

- **About another folder.** The section names a folder Claude Code has worked in that is not this one, yet it loads here. *Move it to that folder* takes it out of the file and adds it to `CLAUDE.local.md` in the folder it names. How far loading there was checked is said below, and in the change before you apply it.
- **Repeated.** The same or nearly the same text is in two files that both load here. *Remove this copy* takes it out of the file you choose.
- **Long.** Over 2,000 characters of its own.

Every fix is shown as a diff first, with a copy kept and Undo. For these files Undo puts the whole file back, and refuses if the file was changed since. In session records of real projects from Claude Code 2.1.357 and 2.1.358, `CLAUDE.md` and `CLAUDE.local.md` of a parent folder do load in the folders under it. This could not be repeated in a test folder: project instruction files did not load there at all in `claude -p`, most likely because the folder was never trusted.

**Ask Claude for a tighter version** is optional and runs only when you click it. It says first that it sends that one file to Claude through the `claude` program on your computer and uses your plan. It runs in safe mode without tools and saves no conversation. The answer comes back section by section as a diff that you accept or reject. Next to what Claude says it removed or joined, the tool lists every old line it cannot find in the new text, so no rule is dropped unseen.

## Capture live traffic

Session files leave out parts of what was sent. **Live capture**, at the top right, saves the complete body of every request and response and lists them as they arrive. It covers all your Claude Code conversations, also ones that are already running. Press **Start capture** to begin and **Stop** to end it.

Claude Code does the saving itself, through its own `OTEL_LOG_RAW_API_BODIES` setting, so there is still no proxy. Start adds that one line to `~/.claude/settings.json`. Stop sets it to `"0"`, because running sessions do not notice a line that is only taken out, and removes it 10 seconds later. In a test with Claude Code 2.1.358 and a local stand-in for the API, a running session was captured from its next request on, was no longer captured after Stop, and the settings file ended up as it was before.

Requests from before the start are not included, nor are HTTP headers and Claude's hidden reasoning. A request that got no answer is saved but not listed. The files hold whole conversations and add up fast: capture stops by itself at 2 GB while this tool is running, and **Delete saved** removes them. If you close the tool while capturing, Claude Code goes on saving until you open it again and press Stop.

## Change the context

**Edit a session.** Tick items to remove, or open one to change its text. The tool writes an edited copy to `~/.claude-context-debug/edited` and gives you the command to resume it. Your original session is only read, never changed.

> **Experimental.** This depends on Claude Code's internal session format. In a small test with version 2.1.358 (`claude -p --resume`), one file result was removed and another was changed. The resumed copy no longer knew the removed text, answered with the changed text, and its context was about 14,400 tokens smaller. Long sessions have not been tested. Claude may lose earlier hidden reasoning, because that reasoning is tied to the original text.

When you continue a copy, Claude Code writes to that same file in `~/.claude-context-debug/edited`, so it does not appear in the conversation list.

**Trim the setup.** Setup lists what loaded at the start of the session by kind. Open a group to see every item, where it comes from and where it was used; for shorter skill descriptions it shows each text with the part that would be cut. *Try it in one session* writes your choice to a settings file for `claude --settings`, so your normal settings stay as they are. *Fix it for this folder* opens the folder's page, where the same choice can be written to the folder's settings.

Startup size varies from session to session, because servers do not always connect in time. Whether Claude still does the work as well with fewer skills, agents and tools has not been measured.

## How accurate is it?

- **Totals are exact.** They come from the usage numbers the API returned.
- **Item sizes are estimates.** They are scaled to add up to the exact total when the session has a full request record. Older sessions may lack the system prompt and tool definitions, and the page says so.
- **Costs use API list prices** from December 2026. On a subscription, read them as relative weight. Only the main conversation is counted, not subagents.
- **Causes come from the records**: time gaps, compactions, model changes, and changes to tools, system prompt or history. If none of them explains a lost cache, the page says the cause is unknown.
- **"Items you could remove" uses simple rules**, not an understanding of your task. Check before you remove anything.
- **Folder numbers cover the last 30 days.** Conversations, tokens, share read from cache, cache losses and compactions are exact, counted from every request in the period, subagents included. Cost is those tokens at list prices. What a single item cost is an estimate: its share of the startup size times what the startup context cost in that folder.
- **"Not used here" is evidence, not proof.** It means no call in the recorded sessions of the last 30 days. What is switched off can be switched on again with Undo.

Claude Code's session format is internal and can change in any update, and so can the settings above. This was built against version 2.1.358.

## Privacy

Sessions can contain secrets. The server listens on 127.0.0.1 only and refuses requests from other websites. Session files are only read. The only files it changes outside its own folder are the ones you approve on a folder's page, after seeing the exact change: that folder's `.claude/settings.local.json` or `.claude/settings.json`, `CLAUDE.md` or `CLAUDE.local.md` files that load there, which can include `~/.claude/CLAUDE.md`, and your own `~/.claude/settings.json`, from the All folders page and for live capture. A change request never carries a path; the server works the file out from the folder. To judge where items come from it reads, but never changes, Claude Code's settings, its list of installed plugins and `.claude.json`.

Its own files are in `~/.claude-context-debug`: a usage cache, edited copies, the trim file, the record of changes with a copy of each file from before, and any raw captures. Edited copies, file copies and raw captures can contain your text, so delete them when you are done. Nothing is sent anywhere, except one instruction file to Claude when you click *Ask Claude for a tighter version*. Use `--demo` for screenshots and bug reports: its folders are made up and live inside the demo data, so nothing you try there touches a real file.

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

Please never attach real session files to an issue.

## Licence

MIT. This is an independent project, not made or endorsed by Anthropic.
