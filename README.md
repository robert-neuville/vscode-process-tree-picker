# Process Tree Picker

A VS Code extension that replaces the default `pickProcessPID` dropdown with a sortable, hierarchical TreeView Webview.

Tired of having to search for a specific process in the VS Code "Quick Pick" window when debugging multi-process or system-level applications, I felt the need for a hierarchical tree view.

As an experienced C/C++ developer — having used Visual Studio for years, but being new to both VS Code and TypeScript — I turned to AI to generate the bulk of the code.


## Features

- Displays parent/child process relationships.
- Sortable by **Process Name** or **PID**.
- Real-time filtering by PID, name, or command line, with automatic filter caching per workspace.
- Refresh button (`F5`) and full keyboard navigation (`↑`, `↓`, `Enter`, `Esc`, `←`/`→`).
- Supports filling both `processId` and `program` from a single selection.
- Configurable display mode: standard editor tab (`internal`) or detached floating window (`new_window`).

## Commands

- `processTreePicker.pickProcessPID` pick a process PID
- `processTreePicker.pickProcessName` pick a process program name

⚠️ `pickProcessName` may be `undefined` if privileges are needed to read process name

## Screenshots

 - As an internal window

<a href="https://raw.githubusercontent.com/robert-neuville/vscode_processTreePicker/refs/tags/0.3.0/images/internal.png" target="_blank">
  <img src="images/internal.png" alt="As an internal window" width="400">
</a>

 - As a new window

<a href="https://raw.githubusercontent.com/robert-neuville/vscode_processTreePicker/refs/tags/0.3.0/images/new_window.png" target="_blank">
  <img src="images/new_window.png" alt="As a new window" width="400">
</a>

 - Settings

<a href="https://raw.githubusercontent.com/robert-neuville/vscode_processTreePicker/refs/tags/0.3.0/images/settings.png" target="_blank">
  <img src="images/settings.png" alt="Settings" width="400">
</a>


## Settings (`settings.json`)

```json
{
  "processTreePicker.viewMode": "internal",
  "processTreePicker.defaultFilter": "",
  "processTreePicker.excludePatterns": ["svchost.exe", "conhost.exe"]
}
```

- `processTreePicker.viewMode`: `"internal"` (default) opens in an editor tab; `"new_window"` detaches the picker into a floating window.
- `processTreePicker.defaultFilter`: Fallback filter used only when no cached filter has been saved yet (or overridden by `launch.json` `inputs`).

## Usage in `launch.json`

### Attach with both `program` and `processId` (e.g., `cppdbg`)
```json
{
  "name": "Attach (Process Tree Picker)",
  "type": "cppdbg",
  "request": "attach",
  "program": "${command:processTreePicker.pickProcessName}",
  "processId": "${command:processTreePicker.pickProcessPID}"
}
```

### Attach with `processId` only (e.g., `cppvsdbg`)
```json
{
  "name": "Attach (MSVC)",
  "type": "cppvsdbg",
  "request": "attach",
  "processId": "${command:processTreePicker.pickProcessPID}"
}
```

### With custom options per configuration (`inputs`)
```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Attach to Main App",
      "type": "cppdbg",
      "request": "attach",
      "program": "${input:pickMainProgram}",
      "processId": "${input:pickMainPid}"
    }
  ],
  "inputs": [
    {
      "id": "pickMainProgram",
      "type": "command",
      "command": "processTreePicker.pickProcessName",
      "args": {
        "title": "Select Main App Process",
        "viewMode": "new_window",
        "excludePatterns": ["svchost.exe", "conhost.exe"]
      }
    },
    {
      "id": "pickMainPid",
      "type": "command",
      "command": "processTreePicker.pickProcessPID"
    }
  ]
}
```

### Test command (output selected process pid and program as console output)

```json
{
    "name": "Test Process Tree Picker",
    "type": "node",
    "request": "launch",
    "console": "integratedTerminal",
    "runtimeArgs":
    [
        "-e",
        "console.log('pickProcessPID value:', process.env.pickProcessPID);console.log('pickProcessName value:', process.env.pickProcessName);"
    ],
    "env":
    {
        "pickProcessPID": "${command:processTreePicker.pickProcessPID}",
        "pickProcessName": "${command:processTreePicker.pickProcessName}"
    }
}
```

## Packaging

```bash
npx @vscode/vsce package
code --install-extension process-tree-picker-0.2.0.vsix
```