# Contributing to Mim

Issues and pull requests are welcome in English or Turkish. / Türkçe ya da İngilizce yazabilirsin.

## Run the tests

```bash
python3 -m unittest discover -s tests
```

They use a temporary vault and never touch your notes. No packages to install; `git` must be available.

## Ground rules

- No third-party runtime packages. Python standard library and plain JavaScript only.
- Never lose user data: writes are atomic and locked, deletes go to the trash.
- For a bug fix, add a test that fails without it.
- Interface: neutral colours, no emoji, colour only where it carries information.
- Open an issue before a large change so we can agree on the approach.

## Where things are

| File | Purpose |
| --- | --- |
| `vault_store.py` | Locking, safe writes, frontmatter |
| `vault_engine.py` | Projects, notes, tasks, search, trash, version history |
| `arama.py` | Word stems, synonyms, typo correction |
| `mcp_server.py` | The MCP server AI tools connect to |
| `server.py` | Local web server |
| `ag.py` | Access from your Tailscale network |
| `baglanti.py` | Shows which AI tools are connected |
| `yedek.py` | Old versions, restore, zip copy |
| `pencere.py` | Desktop window (GTK 4 + WebKit) |
| `static/` | Interface |

Never put real notes, passwords or API keys in an issue.
