const vscode = require('vscode');
const { exec } = require('child_process');
const fs = require('fs');

const LAST_FILTER_KEY = 'processTreePicker.lastFilter';

let pendingPick = null;
let lastPick = null;
let lastPickTime = 0;

/**
 * Retrieves running processes with PID, PPID, Name, CommandLine, and ExecutablePath.
 * Windows: Win32_Process via PowerShell.
 * Linux/macOS: ps (+ /proc/<pid>/exe on Linux).
 */
function getProcesses() {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const cmd = isWin
      ? 'powershell -NoProfile -Command "Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, CommandLine, ExecutablePath | ConvertTo-Json -Compress"'
      : 'ps -eo pid=,ppid=,comm=,args=';

    exec(cmd, { maxBuffer: 1024 * 1024 * 15 }, (err, stdout) => {
      if (err) return reject(err);

      if (isWin) {
        const parsed = JSON.parse(stdout || '[]');
        const list = Array.isArray(parsed) ? parsed : [parsed];
        resolve(list.map(p => ({
          pid: Number(p.ProcessId),
          ppid: Number(p.ParentProcessId),
          name: p.Name || '',
          cmd: p.CommandLine || '',
          exe: p.ExecutablePath || ''
        })));
      } else {
        const list = stdout
          .trim()
          .split('\n')
          .map(line => {
            const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/);
            if (!match) return null;

            const pid = Number(match[1]);
            const cmdLine = match[4] || '';
            let exe = '';

            if (process.platform === 'linux') {
              try {
                exe = fs.readlinkSync(`/proc/${pid}/exe`);
              } catch {
                exe = '';
              }
            }
            if (!exe && cmdLine) {
              const firstToken = cmdLine.split(/\s+/)[0];
              if (firstToken && firstToken.startsWith('/')) {
                exe = firstToken;
              }
            }

            return {
              pid,
              ppid: Number(match[2]),
              name: match[3],
              cmd: cmdLine,
              exe
            };
          })
          .filter(Boolean);
        resolve(list);
      }
    });
  });
}

/**
 * Merges launch.json input args, cached filter, and workspace/user settings.
 * Filter priority: args.defaultFilter > cached lastFilter > settings defaultFilter.
 */
function getConfig(context, args = {}) {
  const cfg = vscode.workspace.getConfiguration('processTreePicker');
  const viewMode = args.viewMode ?? cfg.get('viewMode', 'internal');
  const cachedFilter = context.workspaceState.get(LAST_FILTER_KEY);
  const defaultFilter =
    args.defaultFilter !== undefined
      ? args.defaultFilter
      : (cachedFilter !== undefined ? cachedFilter : cfg.get('defaultFilter', ''));

  const rawExcludes = Array.isArray(args.excludePatterns)
    ? args.excludePatterns
    : cfg.get('excludePatterns', []);

  return {
    viewMode,
    defaultFilter,
    excludePatterns: rawExcludes.map(p => String(p).toLowerCase())
  };
}

/**
 * Filters out processes matching any exclude pattern.
 */
function applyExclusions(processes, excludePatterns) {
  if (!excludePatterns.length) return processes;
  return processes.filter(p => {
    const name = p.name.toLowerCase();
    const cmd = p.cmd.toLowerCase();
    const exe = p.exe.toLowerCase();
    return !excludePatterns.some(pat => name.includes(pat) || cmd.includes(pat) || exe.includes(pat));
  });
}

/**
 * Generates the Webview HTML with a fixed toolbar, sticky table header, sortable TreeView, and keyboard navigation.
 */
function getWebviewContent(processes, defaultFilter = '') {
  const safeJson = JSON.stringify(processes).replace(/</g, '\\u003c');
  const safeFilter = JSON.stringify(defaultFilter).replace(/</g, '\\u003c');

  return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <style>
    html, body {
      height: 100%;
      margin: 0;
      padding: 0;
      overflow: hidden;
    }
    body {
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      display: flex;
      flex-direction: column;
      padding: 12px;
      box-sizing: border-box;
    }
    .toolbar {
      display: flex;
      gap: 8px;
      margin-bottom: 10px;
      flex-shrink: 0;
    }
    .filter-wrapper { position: relative; flex: 1; display: flex; align-items: center; }
    input {
      width: 100%; padding: 6px 28px 6px 8px; box-sizing: border-box;
      background: var(--vscode-input-background); color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border);
    }
    .clear-btn {
      position: absolute; right: 4px; padding: 2px 6px;
      background: transparent; color: var(--vscode-input-foreground);
      opacity: 0.7; font-size: 12px; line-height: 1;
    }
    .clear-btn:hover { background: var(--vscode-toolbar-hoverBackground); opacity: 1; }
    .clear-btn.hidden { display: none; }
    button {
      padding: 6px 12px; cursor: pointer; border: none;
      background: var(--vscode-button-background); color: var(--vscode-button-foreground);
    }
    button:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
    button:disabled { opacity: 0.6; cursor: wait; }
    .table-container {
      flex: 1;
      overflow-y: auto;
      min-height: 0;
    }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 5px 8px; border-bottom: 1px solid var(--vscode-panel-border); }
    thead th {
      position: sticky;
      top: 0;
      background: var(--vscode-editor-background);
      z-index: 1;
      cursor: pointer;
      user-select: none;
      white-space: nowrap;
      box-shadow: inset 0 -1px 0 var(--vscode-panel-border);
    }
    thead th:hover { background: var(--vscode-list-hoverBackground); }
    tbody tr { cursor: pointer; }
    tbody tr:hover { background: var(--vscode-list-hoverBackground); }
    tbody tr.selected {
      background: var(--vscode-list-activeSelectionBackground);
      color: var(--vscode-list-activeSelectionForeground);
    }
    tbody tr.selected .muted { color: var(--vscode-list-activeSelectionForeground); opacity: 0.85; }
    .toggle {
      display: inline-block; width: 16px; text-align: center;
      cursor: pointer; user-select: none; opacity: 0.8;
    }
    .muted {
      color: var(--vscode-descriptionForeground); font-size: 12px;
      max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div class="filter-wrapper">
      <input id="filter" type="text" placeholder="Filter by PID, name, executable, or command line... (↑↓ navigate, Enter select, Esc cancel)" autofocus />
      <button id="clearBtn" class="clear-btn hidden" type="button" title="Clear filter">✕</button>
    </div>
    <button id="refreshBtn" type="button" title="Refresh process list (F5)">↻ Refresh</button>
  </div>

  <div class="table-container">
    <table>
      <thead>
        <tr>
          <th data-sort="name">Process <span id="sort-name"></span></th>
          <th data-sort="pid">PID <span id="sort-pid"></span></th>
          <th data-sort="exe">Executable <span id="sort-exe"></span></th>
          <th>Command Line</th>
        </tr>
      </thead>
      <tbody id="rows"></tbody>
    </table>
  </div>

  <script>
    const vscode = acquireVsCodeApi();
    let roots = [];
    let flatVisibleNodes = [];
    let selectedIndex = 0;

    let sortKey = 'name';
    let sortAsc = true;
    const collapsed = new Set();

    const tbody = document.getElementById('rows');
    const filterInput = document.getElementById('filter');
    const clearBtn = document.getElementById('clearBtn');
    const refreshBtn = document.getElementById('refreshBtn');

    function escapeHtml(str) {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }

    function updateClearButton() {
      clearBtn.classList.toggle('hidden', filterInput.value.length === 0);
    }

    function buildTree(list) {
      const map = new Map();
      for (const p of list) {
        map.set(p.pid, { ...p, children: [] });
      }
      const treeRoots = [];
      for (const node of map.values()) {
        if (node.ppid !== node.pid && map.has(node.ppid)) {
          map.get(node.ppid).children.push(node);
        } else {
          treeRoots.push(node);
        }
      }
      return treeRoots;
    }

    function sortTree(nodes) {
      nodes.sort((a, b) => {
        let cmp = 0;
        if (sortKey === 'pid') {
          cmp = a.pid - b.pid;
        } else if (sortKey === 'exe') {
          cmp = a.exe.localeCompare(b.exe, undefined, { sensitivity: 'base' });
        } else {
          cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        }
        return sortAsc ? cmp : -cmp;
      });
      for (const n of nodes) {
        if (n.children.length) sortTree(n.children);
      }
    }

    function filterTree(nodes, q) {
      if (!q) return nodes;
      const result = [];
      for (const n of nodes) {
        const filteredChildren = filterTree(n.children, q);
        const matches =
          String(n.pid).includes(q) ||
          n.name.toLowerCase().includes(q) ||
          n.exe.toLowerCase().includes(q) ||
          n.cmd.toLowerCase().includes(q);
        if (matches || filteredChildren.length > 0) {
          result.push({ ...n, children: filteredChildren });
        }
      }
      return result;
    }

    function updateSelectionHighlight(scroll = false) {
      const rows = tbody.querySelectorAll('tr');
      rows.forEach((tr, i) => {
        tr.classList.toggle('selected', i === selectedIndex);
      });
      if (scroll && rows[selectedIndex]) {
        rows[selectedIndex].scrollIntoView({ block: 'nearest' });
      }
    }

    function selectNode(node) {
      vscode.postMessage({
        command: 'select',
        pid: String(node.pid),
        exe: node.exe || '',
        filter: filterInput.value
      });
    }

    function render(preservePid = null) {
      const q = filterInput.value.trim().toLowerCase();
      const visibleRoots = filterTree(roots, q);
      sortTree(visibleRoots);

      document.getElementById('sort-name').textContent = sortKey === 'name' ? (sortAsc ? '▲' : '▼') : '';
      document.getElementById('sort-pid').textContent = sortKey === 'pid' ? (sortAsc ? '▲' : '▼') : '';
      document.getElementById('sort-exe').textContent = sortKey === 'exe' ? (sortAsc ? '▲' : '▼') : '';

      tbody.innerHTML = '';
      flatVisibleNodes = [];

      function appendNode(node, depth) {
        const hasChildren = node.children.length > 0;
        const isCollapsed = !q && collapsed.has(node.pid);
        const rowIndex = flatVisibleNodes.length;
        flatVisibleNodes.push(node);

        const tr = document.createElement('tr');
        const indent = depth * 18;
        const caret = hasChildren ? (isCollapsed ? '▸' : '▾') : '';

        tr.innerHTML = \`
          <td style="padding-left: \${8 + indent}px">
            <span class="toggle">\${caret}</span>
            <span>\${escapeHtml(node.name)}</span>
          </td>
          <td>\${node.pid}</td>
          <td class="muted" title="\${escapeHtml(node.exe)}">\${escapeHtml(node.exe)}</td>
          <td class="muted" title="\${escapeHtml(node.cmd)}">\${escapeHtml(node.cmd)}</td>
        \`;

        if (hasChildren) {
          tr.querySelector('.toggle').addEventListener('click', (e) => {
            e.stopPropagation();
            if (collapsed.has(node.pid)) collapsed.delete(node.pid);
            else collapsed.add(node.pid);
            render(node.pid);
          });
        }

        tr.addEventListener('click', () => {
          selectedIndex = rowIndex;
          selectNode(node);
        });

        tbody.appendChild(tr);

        if (hasChildren && !isCollapsed) {
          for (const child of node.children) {
            appendNode(child, depth + 1);
          }
        }
      }

      for (const root of visibleRoots) {
        appendNode(root, 0);
      }

      if (preservePid !== null) {
        const foundIdx = flatVisibleNodes.findIndex(n => n.pid === preservePid);
        selectedIndex = foundIdx >= 0 ? foundIdx : 0;
      } else if (selectedIndex >= flatVisibleNodes.length) {
        selectedIndex = Math.max(0, flatVisibleNodes.length - 1);
      }

      updateSelectionHighlight(false);
    }

    function requestRefresh() {
      refreshBtn.disabled = true;
      refreshBtn.textContent = 'Loading...';
      vscode.postMessage({ command: 'refresh' });
    }

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.command === 'updateProcesses') {
        const currentPid = flatVisibleNodes[selectedIndex]?.pid ?? null;
        roots = buildTree(msg.processes);
        render(currentPid);
        refreshBtn.disabled = false;
        refreshBtn.textContent = '↻ Refresh';
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (flatVisibleNodes.length > 0) {
          selectedIndex = (selectedIndex + 1) % flatVisibleNodes.length;
          updateSelectionHighlight(true);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (flatVisibleNodes.length > 0) {
          selectedIndex = (selectedIndex - 1 + flatVisibleNodes.length) % flatVisibleNodes.length;
          updateSelectionHighlight(true);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const node = flatVisibleNodes[selectedIndex];
        if (node) selectNode(node);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        vscode.postMessage({ command: 'cancel', filter: filterInput.value });
      } else if (e.key === 'F5') {
        e.preventDefault();
        requestRefresh();
      } else if (document.activeElement !== filterInput) {
        const node = flatVisibleNodes[selectedIndex];
        if (node && node.children.length > 0) {
          if (e.key === 'ArrowLeft' && !collapsed.has(node.pid)) {
            e.preventDefault();
            collapsed.add(node.pid);
            render(node.pid);
          } else if (e.key === 'ArrowRight' && collapsed.has(node.pid)) {
            e.preventDefault();
            collapsed.delete(node.pid);
            render(node.pid);
          }
        }
      }
    });

    document.querySelectorAll('th[data-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const currentPid = flatVisibleNodes[selectedIndex]?.pid ?? null;
        const key = th.dataset.sort;
        if (sortKey === key) sortAsc = !sortAsc;
        else { sortKey = key; sortAsc = true; }
        render(currentPid);
      });
    });

    clearBtn.addEventListener('click', () => {
      filterInput.value = '';
      selectedIndex = 0;
      updateClearButton();
      vscode.postMessage({ command: 'saveFilter', filter: '' });
      render();
      filterInput.focus();
    });

    refreshBtn.addEventListener('click', requestRefresh);
    filterInput.addEventListener('input', () => {
      selectedIndex = 0;
      updateClearButton();
      vscode.postMessage({ command: 'saveFilter', filter: filterInput.value });
      render();
    });

    // Initialize
    filterInput.value = ${safeFilter};
    updateClearButton();
    filterInput.select();
    roots = buildTree(${safeJson});
    render();
  </script>
</body>
</html>`;
}

/**
 * Opens the Webview picker and resolves with { pid, exe } or undefined if canceled.
 */
async function openProcessPickerWebview(context, args) {
  const { viewMode, defaultFilter, excludePatterns } = getConfig(context, args);
  const processes = applyExclusions(await getProcesses(), excludePatterns);

  return new Promise((resolve) => {
    let resolved = false;
    const panel = vscode.window.createWebviewPanel(
      'processTreePicker',
      args?.title || 'Select a Process',
      vscode.ViewColumn.Active,
      { enableScripts: true }
    );

    panel.webview.html = getWebviewContent(processes, defaultFilter);

    if (viewMode === 'new_window') {
      vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
    }

    panel.webview.onDidReceiveMessage(async (msg) => {
      if (msg.command === 'saveFilter') {
        await context.workspaceState.update(LAST_FILTER_KEY, msg.filter ?? '');
      } else if (msg.command === 'select' && msg.pid && !resolved) {
        resolved = true;
        await context.workspaceState.update(LAST_FILTER_KEY, msg.filter ?? '');
        panel.dispose();
        resolve({ pid: String(msg.pid), exe: msg.exe || '' });
      } else if (msg.command === 'cancel' && !resolved) {
        resolved = true;
        await context.workspaceState.update(LAST_FILTER_KEY, msg.filter ?? '');
        panel.dispose();
        resolve(undefined);
      } else if (msg.command === 'refresh') {
        try {
          const currentConfig = getConfig(context, args);
          const updated = applyExclusions(await getProcesses(), currentConfig.excludePatterns);
          panel.webview.postMessage({ command: 'updateProcesses', processes: updated });
        } catch (err) {
          vscode.window.showErrorMessage(`Failed to refresh process list: ${err.message}`);
          panel.webview.postMessage({ command: 'updateProcesses', processes: [] });
        }
      }
    });

    panel.onDidDispose(() => {
      if (!resolved) {
        resolved = true;
        resolve(undefined);
      }
    });
  });
}

/**
 * Shares a single Webview selection between pickProcessPID and pickProcessName.
 */
async function pickProcessPIDOnce(context, args) {
  if (lastPick && (Date.now() - lastPickTime) < 3000) {
    return lastPick;
  }

  if (!pendingPick) {
    pendingPick = openProcessPickerWebview(context, args).then((result) => {
      pendingPick = null;
      if (result) {
        lastPick = result;
        lastPickTime = Date.now();
      }
      return result;
    });
  }

  return pendingPick;
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('processTreePicker.pickProcessPID', async (args) => {
      const res = await pickProcessPIDOnce(context, args);
      return res ? res.pid : undefined;
    }),
    vscode.commands.registerCommand('processTreePicker.pickProcessName', async (args) => {
      const res = await pickProcessPIDOnce(context, args);
      return res ? res.exe : undefined;
    })
  );
}

function deactivate() {}

module.exports = { activate, deactivate };