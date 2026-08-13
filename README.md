# port-killer

A Windows CLI tool to list open ports and interactively kill the processes using them.

## Prerequisites

- **Windows 10** or later
- **Node.js v16+** — download from https://nodejs.org

Verify you have Node.js installed:

```powershell
node -v
npm -v
```

---

## Installation

### 1. Install

```powershell
npm i @its_seraj/port-killer
```

---

install globally so you can type `port-killer` from any terminal:

```powershell
npm i -g @its_seraj/port-killer
```

Then run it from anywhere:

```powershell
port-killer
```

To uninstall:

```powershell
npm uninstall -g @its_seraj/port-killer
```

---

## Usage

```powershell
node dist/killport.js           # show user-level ports only (default)
node dist/killport.js --all     # include system ports
node dist/killport.js --debug   # show what is being filtered and why
```

### Controls

| Key         | Action                        |
|-------------|-------------------------------|
| `↑` / `↓`  | Move cursor                   |
| `Space`     | Select / deselect a process   |
| `Enter`     | Confirm selection and kill    |
| `Esc`       | Exit                          |

After killing a port the list refreshes automatically so you can kill more.

---

## Notes

- Run your terminal **as Administrator** if you need to kill processes owned by other users or services.
- The `dist/killport.js` file is fully self-contained — you can copy it to any Windows machine with Node.js and run it directly without `npm install`.
- Use `--all` flag if your port is not showing up (it may be running under a service account).
- Use `--debug` to see every port and whether it is being filtered, to help diagnose missing entries.
