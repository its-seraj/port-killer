#!/usr/bin/env node
'use strict';

const { execSync } = require('child_process');
const chalk = require('chalk');
const Table = require('cli-table3');
const inquirer = require('inquirer');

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

// Processes that are Windows kernel/service internals — not user-killable
const SYSTEM_PROCESSES = new Set([
  'system', 'system idle process', 'registry', 'smss.exe', 'csrss.exe',
  'wininit.exe', 'winlogon.exe', 'lsass.exe', 'services.exe', 'svchost.exe',
  'ntoskrnl.exe', 'hal.dll', 'spoolsv.exe', 'dwm.exe', 'fontdrvhost.exe',
  'memory compression', 'secure system', 'dllhost.exe', 'runtimebroker.exe',
  'wmiprvse.exe', 'searchindexer.exe', 'dashost.exe', 'wuauclt.exe',
  'audiodg.exe', 'conhost.exe', 'taskhostw.exe', 'sihost.exe', 'ctfmon.exe',
  'lsaiso.exe', 'msmpeng.exe', 'nissrv.exe', 'securityhealthservice.exe',
  'sgrmbroker.exe', 'msdtc.exe', 'wlanext.exe', 'unsecapp.exe',
]);

function isSystemProcess(name, pid) {
  if (pid <= 4) return true;
  return SYSTEM_PROCESSES.has(name.toLowerCase());
}

function buildPortList({ showAll = false } = {}) {
  const ports      = parseNetstat(runNetstat());
  const processMap = parseTasklist(runTasklist());

  const enriched = ports.map(p => ({
    ...p,
    processName: processMap.get(p.pid) || 'Unknown',
  }));

  if (showAll) return enriched.sort((a, b) => a.port - b.port);

  return enriched
    .filter(p => !isSystemProcess(p.processName, p.pid))
    .sort((a, b) => a.port - b.port);
}

// ─── Table Renderer ───────────────────────────────────────────────────────────

function renderTable(ports) {
  const table = new Table({
    head: [
      chalk.cyan('PORT'),
      chalk.cyan('PROTO'),
      chalk.cyan('STATE'),
      chalk.cyan('PID'),
      chalk.cyan('PROCESS NAME'),
    ],
    colWidths: [8, 7, 12, 8, 35],
    style: { head: [], border: ['gray'] },
  });

  for (const p of ports) {
    const sys     = isSystemProcess(p.processName, p.pid);
    const nameCol = sys ? chalk.dim(p.processName) : chalk.green(p.processName);
    const portCol = sys ? chalk.dim(String(p.port)) : chalk.yellow(String(p.port));
    table.push([portCol, p.protocol, p.state, String(p.pid), nameCol]);
  }

  console.log(table.toString());
}

// ─── Interactive Prompt ───────────────────────────────────────────────────────

// Returns selected items, or null if user pressed Esc to exit
async function promptSelection(ports) {
  const maxNameLen = 28;
  const choices = ports.map(p => {
    const truncName = p.processName.length > maxNameLen
      ? p.processName.slice(0, maxNameLen - 1) + '…'
      : p.processName;

    return {
      name: [
        chalk.yellow(String(p.port).padEnd(6)),
        p.protocol.padEnd(5),
        p.state.padEnd(11),
        chalk.dim(String(p.pid).padEnd(7)),
        chalk.green(truncName),
      ].join(' '),
      value: p,
      short: `port ${p.port} (${p.processName})`,
    };
  });

  return new Promise((resolve) => {
    let escaped = false;

    // Intercept Esc before inquirer sees it
    const onKeypress = (str, key) => {
      if (key && key.name === 'escape') {
        escaped = true;
        // Inject Enter so inquirer resolves cleanly with whatever is selected
        process.stdin.emit('keypress', '\r', { name: 'return', sequence: '\r' });
      }
    };

    process.stdin.on('keypress', onKeypress);

    inquirer.prompt([{
      type: 'checkbox',
      name: 'selected',
      message: 'Select processes to kill  ' + chalk.dim('(Space=select  Enter=confirm  Esc=exit)') + ':',
      choices,
      pageSize: 20,
    }]).then(({ selected }) => {
      process.stdin.removeListener('keypress', onKeypress);
      resolve(escaped ? null : selected);
    });
  });
}

async function confirmKill(items) {
  console.log('\n' + chalk.bold('Selected for termination:'));
  for (const i of items) {
    console.log(`  ${chalk.yellow(i.port)}  ${chalk.green(i.processName)}  (PID ${i.pid})`);
  }

  const { confirmed } = await inquirer.prompt([{
    type: 'confirm',
    name: 'confirmed',
    message: chalk.red(`Kill ${items.length} process(es)?`),
    default: false,
  }]);

  return confirmed;
}

// ─── Kill Processes ───────────────────────────────────────────────────────────

function killProcesses(items) {
  const pids = [...new Set(items.map(i => i.pid))];

  console.log('\n' + chalk.bold('Results:'));

  for (const pid of pids) {
    const item = items.find(i => i.pid === pid);
    try {
      execSync(`taskkill /F /PID ${pid}`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
      console.log(`  ${chalk.bgGreen.black(' KILLED ')}  port ${chalk.yellow(item.port)}  ${item.processName}  (PID ${pid})`);
    } catch (err) {
      const msg    = (err.stderr || err.stdout || err.message || '').trim();
      const reason = (msg.toLowerCase().includes('access') || msg.toLowerCase().includes('denied'))
        ? 'Access denied — run as Administrator'
        : msg.split('\n')[0];
      console.log(`  ${chalk.bgRed.white(' FAILED ')}  port ${chalk.yellow(item.port)}  ${item.processName}  (PID ${pid})`);
      console.log(`           ${chalk.dim(reason)}`);
    }
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const args    = process.argv.slice(2);
  const showAll = args.includes('--all') || args.includes('-a');
  const debug   = args.includes('--debug');

  console.log(chalk.bold.cyan('\n  PORT KILLER'));
  console.log(chalk.dim('  Lists all open listening ports — select to kill\n'));

  if (showAll) console.log(chalk.yellow('  [--all] Showing all ports including system processes\n'));

  // Loop: after killing, refresh and show the list again
  while (true) {
    let ports;
    try {
      if (debug) {
        const raw = buildPortList({ showAll: true });
        console.log(chalk.dim('  --- DEBUG: all raw ports before filter ---'));
        for (const p of raw) {
          const filtered = isSystemProcess(p.processName, p.pid);
          const marker   = filtered ? chalk.red('FILTERED') : chalk.green('VISIBLE ');
          console.log(`  ${marker}  port ${String(p.port).padEnd(6)} pid ${String(p.pid).padEnd(7)} ${p.processName}`);
        }
        console.log(chalk.dim('  --- end debug ---\n'));
      }
      ports = buildPortList({ showAll });
    } catch (err) {
      console.error(chalk.red('Error collecting port data: ') + err.message);
      process.exit(1);
    }

    if (ports.length === 0) {
      console.log(chalk.yellow('\nNo user-level ports found.'));
      console.log(chalk.dim('  Tip: run with --all to see system ports, or --debug to see what is being filtered'));
      process.exit(0);
    }

    renderTable(ports);
    console.log(chalk.dim(`\n  ${ports.length} port(s) found\n`));

    // null means Esc was pressed → exit
    const selected = await promptSelection(ports);

    if (selected === null) {
      console.log(chalk.dim('\nExiting.'));
      process.exit(0);
    }

    if (selected.length === 0) {
      console.log(chalk.dim('\nNo processes selected. Exiting.'));
      process.exit(0);
    }

    const ok = await confirmKill(selected);

    if (!ok) {
      console.log(chalk.dim('\nAborted. Refreshing list...\n'));
      continue;
    }

    killProcesses(selected);
    console.log(chalk.dim('\nRefreshing list...\n'));
    // small pause so killed processes are gone from netstat
    await new Promise(r => setTimeout(r, 500));
  }
}

main().catch(err => {
  console.error(chalk.red('Unexpected error: ') + err.message);
  process.exit(1);
});
