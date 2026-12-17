# Lab

A private, mobile-first page builder. Each page is a Markdown file shaped by its own Claude Code CLI session running in tmux. Pages support diagrams, dropdowns, columns, callouts, inline edits and comments.

## Run

```bash
LAB_HOST=0.0.0.0 LAB_REPO=/path/to/your/repo node server.mjs
```

- Needs Node 18+, tmux and the `claude` CLI (logged in).
- On first run it writes an 8-digit entry code to `data/code`. Open `http://<host>:4777/` and enter it.
- Optional env: `LAB_EFFORT` (default `low`), `LAB_MODEL`.
- `data/` (code, pages, state) is local only and git-ignored.
