# Process Tree Picker

A VS Code extension that replaces the default `pickProcess` dropdown with a sortable, hierarchical TreeView Webview.

## Features

- Displays parent/child process relationships.
- Sortable by **Process Name** or **PID**.
- Real-time filtering by PID, name, or command line, with automatic filter caching per workspace.
- Refresh button (`F5`) and full keyboard navigation (`↑`, `↓`, `Enter`, `Esc`, `←`/`→`).
- Supports filling both `processId` and `program` from a single selection.
- Configurable display mode: standard editor tab (`internal`) or detached floating window (`new_window`).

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
  "program": "${command:processTreePicker.pickProgram}",
  "processId": "${command:processTreePicker.pickProcess}"
}
```

### Attach with `processId` only (e.g., `cppvsdbg`)
```json
{
  "name": "Attach (MSVC)",
  "type": "cppvsdbg",
  "request": "attach",
  "processId": "${command:processTreePicker.pickProcess}"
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
      "command": "processTreePicker.pickProgram",
      "args": {
        "title": "Select Main App Process",
        "viewMode": "new_window",
        "excludePatterns": ["svchost.exe", "conhost.exe"]
      }
    },
    {
      "id": "pickMainPid",
      "type": "command",
      "command": "processTreePicker.pickProcess"
    }
  ]
}
```

## Packaging

```bash
npx @vscode/vsce package
code --install-extension process-tree-picker-0.2.0.vsix
```