<p align="center"><img src="static/mim.svg" width="88" alt="Mim logo"></p>
<h1 align="center">Mim</h1>
<p align="center"><b>One shared memory for all your AI coding tools.</b><br>Start with Claude, continue with Codex, finish in Antigravity. They all know where you left off.</p>
<p align="center"><b>English</b> · <a href="README.tr.md">Türkçe</a></p>

![Mim home screen: the last checkpoint, next step and tasks](docs/img/en-home.png)

*Mim koymak* is Turkish for leaving a mark so you don't forget.

> **The interface is in Turkish and English.** It opens in Turkish; press **EN** at the bottom left to switch. Messages the AI tools read are still in Turkish.

## The problem

Every AI tool starts from zero. You explain the project to Claude, then again to Codex. A bug you solved last month gets solved again. Close the chat and nobody remembers what came next.

## What Mim does

- **Remembers where you left off.** Every project has a "where I left off" and a "next step". Your AI reads them when a chat starts and updates them when the work is done.
- **Keeps AIs from erasing each other.** When one tool overwrites another's checkpoint, the old one stays in the project's history (last 20).
- **Turns solved bugs into shared notes.** Your tools search earlier fixes and decisions before starting over. When an AI tries to save the same lesson twice, Mim points it to the existing note.
- **Sends only what matters.** In our test with 40 projects and 1,000 notes, the start-of-chat summary dropped from about 70,000 characters to about 7,500.
- **Gives you a real screen.** Projects, a task board, notes, a map, full-text search, trash and old versions, all in one window.
- **Is just files.** Your memory is plain Markdown in a folder. Open it in Obsidian, back it up, read it without Mim.

| Project page | Task board |
| --- | --- |
| ![Project page with checkpoint, notes and tasks](docs/img/en-project.png) | ![Task board with three columns](docs/img/en-tasks.png) |

## How is it different?

There are good tools in this space, and some do things Mim doesn't. Based on their READMEs in December 2026:

| Tool | Pick it if you want |
| --- | --- |
| [claude-mem](https://github.com/thedotmack/claude-mem) | Sessions captured automatically, with semantic search |
| [basic-memory](https://github.com/basicmachines-co/basic-memory) | A Markdown knowledge graph with semantic search, used through Obsidian |
| [mcp-memory-service](https://github.com/doobidoo/mcp-memory-service) | A self-hosted memory server with semantic search and a dashboard |
| [Backlog.md](https://github.com/MrLesk/Backlog.md) | Detailed task management inside a Git repo |
| **Mim** | **"Where did I leave off?", tasks and lessons on one screen, shared by every AI tool, with nothing to install from PyPI or npm** |

**What Mim does not do:** it has no embedding-based search (it uses word stems, a Turkish/English synonym list and typo correction), and it does not record chats automatically. The AI has to call it, and it can forget to.

## Quick start

You need Linux and Python 3.11 or newer. `git` is optional, for automatic version history. Developed on Ubuntu with Python 3.12. macOS and Windows are untested.

```bash
git clone https://github.com/kayrodigital-sudo/mim.git
cd mim
PENCERE=tarayici ./baslat.sh
```

That opens Mim in your browser. For its own window, install the GTK packages and run `./baslat.sh`:

```bash
sudo apt install python3-gi gir1.2-gtk-4.0 gir1.2-webkit-6.0
```

| Command | What it does |
| --- | --- |
| `./baslat.sh --kisayol` | Adds Mim to the application menu |
| `./baslat.sh --servis` | Starts Mim with your computer and opens it to devices on your Tailscale network |
| `./baslat.sh --merkez` | Same, and lets AI tools on your other computers use this Mim at `http://<name>:8765/mcp` |
| `./baslat.sh --sunucu http://<name>:8765` | Opens the Mim on that other computer in this window |
| `./baslat.sh --durdur` | Stops the server |

## Connect your AI tools

Run these inside the `mim` folder. The server name is `ai-ikinci-beyin`, the project's former name; Mim's connection screen looks for it, so keep it.

**Claude Code**

```bash
claude mcp add --scope user ai-ikinci-beyin -- python3 "$PWD/mcp_server.py"
```

**Codex**, in `~/.codex/config.toml`

```toml
[mcp_servers.ai-ikinci-beyin]
command = "python3"
args = ["/full/path/to/mim/mcp_server.py"]
```

**Antigravity** (`~/.gemini/config/mcp_config.json`), **Cursor** (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "ai-ikinci-beyin": {
      "command": "python3",
      "args": ["/full/path/to/mim/mcp_server.py"]
    }
  }
}
```

Then open a new chat in a project folder and ask: *"Check Mim and add this project."* Claude Code and Codex connections are tested; Antigravity and Cursor use the same standard protocol but have not been tested yet.

To make it a habit, add one line to each tool's global rules file (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md`):

> At the start of a chat call get_brain_overview from ai-ikinci-beyin. When the work is done, call update_project_checkpoint.

## Privacy and security

- Mim itself makes no cloud calls and has no account or telemetry. Notes an AI tool reads do go to that tool's provider.
- It listens only on your own computer unless you run `--servis` or `--merkez`, which also open it to your Tailscale network. With `--merkez`, AI tools on that network can read and write the memory too. There is no password, so don't use that on a tailnet you share with people you don't trust.
- AI tools are blocked from saving text that looks like a password or API key. This catches common formats, not everything.
- Your notes live in `vault/`, which is git-ignored, so they don't get pushed with the code.

## Contributing

Ideas, bug reports and pull requests are welcome, in English or Turkish. Good places to start:

- **Another language**: translations live in one file, `static/lang.js`
- Task descriptions and checklists
- macOS support
- More words in the synonym list (`arama.py`, one line per group)

See [CONTRIBUTING.md](CONTRIBUTING.md). If Mim is useful to you, a star helps others find it.

## License

[MIT](LICENSE)
