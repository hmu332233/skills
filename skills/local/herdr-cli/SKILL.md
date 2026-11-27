---
name: herdr-cli
description: "Control Herdr through the Herdr CLI (herdr) or the Herdr app (hc, herdr-app). Use only when the user explicitly mentions Herdr, hc, or herdr-app, or asks to use them to run, read, message, or wait on terminals and agents, or to arrange workspaces, spaces, tabs, and panes. Do not use merely because a task could benefit from a background terminal, delegation, or parallel work."
---

# Herdr

Read the installed manual for your environment in full before any Herdr command, then follow it. Do not rely on memory of earlier versions.

## 1. Detect the environment

```bash
echo "HC=${HC_TERMINAL_ID:-} HERDR=${HERDR_ENV:-}"
```

- `HC_TERMINAL_ID` set → Herdr app. Go to 2a.
- `HERDR_ENV=1` → Herdr CLI. Go to 2b.
- Both set → ask the user which one to control.
- Neither → say you are not running inside Herdr and stop.

## 2a. Herdr app

- Run `hc --skill` and follow it for running, reading, messaging, waiting on, and cleaning up programs and agents.
- Only when the user asks to change what they see (new space/tab/pane, split, focus, zoom), also run `herdr-app --skill` and follow it.
- Never launch bare `herdr-app`; it opens or raises the window.

## 2b. Herdr CLI

- Run `herdr --skill` and follow it.
