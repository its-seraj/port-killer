#!/usr/bin/env node
'use strict';

// Zero dependencies — uses only Node.js built-ins: child_process, readline, process

const { execSync } = require('child_process');
const readline = require('readline');

// ─── ANSI Colors ──────────────────────────────────────────────────────────────

const c = {
  reset:     '\x1b[0m',
  bold:      '\x1b[1m',
  dim:       '\x1b[2m',
  red:       '\x1b[31m',
  green:     '\x1b[32m',
  yellow:    '\x1b[33m',
  cyan:      '\x1b[36m',
  bgGreen:   '\x1b[42m\x1b[30m',
  bgRed:     '\x1b[41m\x1b[97m',
  bgCyan:    '\x1b[46m\x1b[30m',
};

function color(code, text) { return `${code}${text}${c.reset}`; }

// ─── Data Collection ──────────────────────────────────────────────────────────

function runNetstat() {
  try {
    return execSync('netstat -ano', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) { return e.stdout || ''; }
}

function runTasklist() {
  try {
    return execSync('tasklist /fo csv /nh', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) { return e.stdout || ''; }
}

// ─── Parsing ──────────────────────────────────────────────────────────────────

function parseNetstat(raw) {
  const results = [];
  const seen = new Set();

  for (const line of raw.split('\n')) {
    const t = line.trim();
    const m = t.match(/^(TCP|UDP)\s+([\d.:[\]]+):(\d+)\s+\S+\s+(LISTENING|ESTABLISHED|TIME_WAIT|CLOSE_WAIT|SYN_SENT)?\s+(\d+)/i);
    if (!m) continue;

    const [, proto, addr, portStr, state, pidStr] = m;
    const port = parseInt(portStr);
    const pid  = parseInt(pidStr);
    const resolvedState = state || (proto.toUpperCase() === 'UDP' ? 'UDP' : 'UNKNOWN');

    if (proto.toUpperCase() === 'TCP' && resolvedState !== 'LISTENING') continue;

    const key = `${pid}:${port}`;
    if (seen.has(key)) continue;
    seen.add(key);

    results.push({ protocol: proto.toUpperCase(), localAddress: addr, port, state: resolvedState, pid });
  }

  return results;
}

function parseTasklist(raw) {
  const map = new Map();
  for (const line of raw.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const cols = t.split('","');
    if (cols.length < 2) continue;
    const name = cols[0].replace(/^"/, '');
    const pid  = parseInt(cols[1].replace(/"/g, ''));
    if (!isNaN(pid)) map.set(pid, name);
  }
  return map;
}

function buildPortList() {
  const ports      = parseNetstat(runNetstat());
  const processMap = parseTasklist(runTasklist());

  return ports
    .map(p => ({ ...p, processName: processMap.get(p.pid) || 'Unknown' }))
    .sort((a, b) => a.port - b.port);
}

// ─── Table Renderer ───────────────────────────────────────────────────────────

const COL = { port: 7, proto: 6, state: 11, pid: 8, name: 34 };

function pad(str, len) {
  const s = String(str);
  return s.length >= len ? s.slice(0, len - 1) + '…' : s.padEnd(len);
}

function renderTable(ports) {
  const sep   = '+' + [COL.port, COL.proto, COL.state, COL.pid, COL.name].map(n => '-'.repeat(n + 2)).join('+') + '+';
  const hCell = (t, w) => color(c.cyan + c.bold, ` ${pad(t, w)} `);

  console.log(sep);
  console.log(`|${hCell('PORT', COL.port)}|${hCell('PROTO', COL.proto)}|${hCell('STATE', COL.state)}|${hCell('PID', COL.pid)}|${hCell('PROCESS NAME', COL.name)}|`);
  console.log(sep);

  for (const p of ports) {
    const isSystem = p.pid <= 4 || p.processName.toLowerCase().includes('system');
    const nameStr  = isSystem ? color(c.red,    pad(p.processName, COL.name))
                              : color(c.green,  pad(p.processName, COL.name));
    const portStr  = color(c.yellow, pad(p.port,     COL.port));
    const pidStr   = color(c.dim,    pad(p.pid,      COL.pid));

    console.log(`| ${portStr} | ${pad(p.protocol, COL.proto)} | ${pad(p.state, COL.state)} | ${pidStr} | ${nameStr} |`);
  }

  console.log(sep);
}

// ─── Interactive Checkbox (raw stdin, no dependencies) ────────────────────────

function renderCheckbox(ports, cursor, selected) {
  const lines = [];
  for (let i = 0; i < ports.length; i++) {
    const p       = ports[i];
    const checked = selected.has(i) ? color(c.green, '[x]') : color(c.dim, '[ ]');
    const isCursor = i === cursor;
    const nameStr = p.pid <= 4 ? color(c.red, pad(p.processName, 28)) : color(c.green, pad(p.processName, 28));
    const row = `  ${checked} ${color(c.yellow, pad(p.port, 6))} ${pad(p.protocol, 5)} ${pad(p.state, 11)} ${color(c.dim, pad(p.pid, 7))} ${nameStr}`;
    lines.push(isCursor ? color(c.bgCyan, `>${row.slice(1)}`) : row);
  }
  return lines.join('\n');
}

function promptCheckbox(ports) {
  return new Promise((resolve) => {
    let cursor   = 0;
    const selected = new Set();

    // Switch stdin to raw mode
    readline.emitKeypressEvents(process.stdin);
    if (process.stdin.isTTY) process.stdin.setRawMode(true);

    // Instructions header
    const header = [
      color(c.dim, '  Use ↑/↓ to move, Space to select, A to toggle all, Enter to confirm, Q/Esc to quit'),
      color(c.dim, `  ${'PORT'.padEnd(6)} ${'PROTO'.padEnd(5)} ${'STATE'.padEnd(11)} ${'PID'.padEnd(7)} PROCESS NAME`),
    ].join('\n');

    let rendered = '';

    function draw() {
      // Clear previous render
      if (rendered) {
        const lines = rendered.split('\n').length;
        process.stdout.write(`\x1b[${lines}A\x1b[0J`);
      }
      rendered = renderCheckbox(ports, cursor, selected);
      process.stdout.write(rendered + '\n');
    }

    process.stdout.write(header + '\n');
    draw();

    function cleanup() {
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
      process.stdin.removeListener('keypress', onKey);
    }

    function onKey(str, key) {
      if (!key) return;

      if (key.name === 'up' || key.name === 'k') {
        cursor = (cursor - 1 + ports.length) % ports.length;
        draw();
      } else if (key.name === 'down' || key.name === 'j') {
        cursor = (cursor + 1) % ports.length;
        draw();
      } else if (key.name === 'space') {
        if (selected.has(cursor)) selected.delete(cursor);
        else selected.add(cursor);
        draw();
      } else if (str === 'a' || str === 'A') {
        if (selected.size === ports.length) selected.clear();
        else ports.forEach((_, i) => selected.add(i));
        draw();
      } else if (key.name === 'return') {
        cleanup();
        resolve(ports.filter((_, i) => selected.has(i)));
      } else if (key.name === 'escape' || str === 'q' || str === 'Q') {
        cleanup();
        resolve([]);
      } else if (key.ctrl && key.name === 'c') {
        cleanup();
        process.exit(0);
      }
    }

    process.stdin.on('keypress', onKey);
  });
}

// ─── Confirm Prompt ───────────────────────────────────────────────────────────

function promptConfirm(message) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`${message} [y/N]: `, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase() === 'y');
    });
  });
}

// ─── Kill Processes ───────────────────────────────────────────────────────────

function killProcesses(items) {
  const pids = [...new Set(items.map(i => i.pid))];

  console.log('\n' + color(c.bold, 'Results:'));

  for (const pid of pids) {
    const item = items.find(i => i.pid === pid);
    try {
      execSync(`taskkill /F /PID ${pid}`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
      console.log(`  ${color(c.bgGreen, ' KILLED ')}  port ${color(c.yellow, item.port)}  ${item.processName}  (PID ${pid})`);
    } catch (err) {
      const msg    = (err.stderr || err.stdout || err.message || '').trim();
      const reason = (msg.toLowerCase().includes('access') || msg.toLowerCase().includes('denied'))
        ? 'Access denied — run as Administrator'
        : msg.split('\n')[0];
      console.log(`  ${color(c.bgRed, ' FAILED ')}  port ${color(c.yellow, item.port)}  ${item.processName}  (PID ${pid})`);
      console.log(`           ${color(c.dim, reason)}`);
    }
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log(color(c.bold + c.cyan, '\n  PORT KILLER'));
  console.log(color(c.dim, '  Lists all open listening ports — select to kill\n'));

  let ports;
  try {
    ports = buildPortList();
  } catch (err) {
    console.error(color(c.red, 'Error collecting port data: ') + err.message);
    process.exit(1);
  }

  if (ports.length === 0) {
    console.log(color(c.yellow, 'No open listening ports found.'));
    process.exit(0);
  }

  renderTable(ports);
  console.log(color(c.dim, `\n  ${ports.length} port(s) found\n`));

  const selected = await promptCheckbox(ports);

  if (selected.length === 0) {
    console.log(color(c.dim, '\nNo processes selected. Exiting.'));
    process.exit(0);
  }

  console.log('\n' + color(c.bold, 'Selected for termination:'));
  for (const i of selected) {
    console.log(`  port ${color(c.yellow, i.port)}  ${color(c.green, i.processName)}  (PID ${i.pid})`);
  }

  const ok = await promptConfirm(color(c.red, `\nKill ${selected.length} process(es)?`));

  if (!ok) {
    console.log(color(c.dim, 'Aborted.'));
    process.exit(0);
  }

  killProcesses(selected);
  console.log('');
}

main().catch(err => {
  console.error(color(c.red, 'Unexpected error: ') + err.message);
  process.exit(1);
});
