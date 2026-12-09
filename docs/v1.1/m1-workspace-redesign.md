# v1.1 M1 — Workspace redesign

M1 reorganised the Blockly hub into a workspace that can start simple for beginners and expose more feedback as students learn. The redesign shipped in [PR #9](https://github.com/wiseby/shiny-robotics/pull/9). This record draws on the M1 planning discussion and the implementation merged into `main`.

## Workspace and presets

Blockly is the primary editor and fills the space available. The application header keeps the program ID, View menu and Focus Mode control accessible. Execution and Generated program share the sidebar, and Messages sits below the editor. On narrower screens the panels stack.

| Preset | Execution | Messages | Generated program |
| --- | --- | --- | --- |
| Beginner | Shown | Hidden | Hidden |
| Student | Shown | Shown | Hidden |
| Developer | Shown | Shown | Shown |

The View menu also lets users toggle each panel independently. Changing visibility sets the displayed preset to **Custom**. Presets affect the layout and leave the same Blockly authoring tools available to every user.

The resizable split layout uses CSS Grid and lightweight dividers. On wider screens users can drag the dividers or focus them and use the arrow, Home and End keys. The browser remembers the preset, custom panel visibility, sidebar width and Messages height in versioned local storage under `shiny-robotics.workspace-layout`. Layout settings are stored separately from the program.

## Panels and Focus Mode

- **Execution** offers Run and Stop and displays connection status, hub run state, robot execution state and failures. The Zero supplies the execution state. Polling continues when the panel is hidden.
- **Messages** collects timestamped run events while the page is open, including when the panel is hidden. It retains up to 1,000 entries, supports System, Debug and Error filters, and clears the displayed history without replaying those entries on the next poll.
- **Generated program** shows read-only JSON with CodeMirror 6. It includes syntax highlighting, line numbers, individual folding controls, Expand all, Collapse all and Copy JSON. Blockly remains the source for program edits.
- **Focus Mode** hides the optional panels and expands the same Blockly workspace. Users can toggle it from the header, the View menu or Ctrl+Shift+F, and exit with Esc. Exiting restores the previous layout, and reloading opens the normal layout. Run polling and message collection continue in Focus Mode.

The redesign preserved the existing Blockly-to-Zero-to-Pico flow and program formats. Emergency stop, the communication watchdog and interactive program input were discussed as later work.

## Acceptance checks

- Select each preset, toggle individual panels and reload to verify that the layout and program return.
- Resize the sidebar and Messages with the pointer and keyboard. Check the stacked layout on a narrow screen.
- Enter and exit Focus Mode with a program on the workspace. Check that the program and the previous layout are retained.
- Start a run with the Zero simulator, toggle Focus Mode and verify that execution continues. Exit Focus Mode and exercise Stop.
- Filter and clear Messages. Verify that clearing stays effective after the next poll.
- Fold and copy the generated JSON. Check that opening one folded section leaves its nested sections folded.

See the [hub manual regression check](../../hub/README.md#manual-workspace-regression-check) for the walkthrough.
