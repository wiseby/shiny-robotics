# Shiny Robotics Blockly Hub v1

Build robot programs visually and inspect the generated [Hub Program JSON v1](../docs/hub-program-format-v1.md) beside the workspace.

```sh
npm ci
npm start
npm test
npm run build
```

Connect Hub blocks in a single sequence. Add an **Execute on robot** block wherever the hub should run a robot program. Connect one or more **Task** blocks inside it, then add motor, wait and parallel instructions to each task. Tasks in the same container retain the robot format's cooperative concurrency.

Use **Values** blocks in hub steps and in robot instructions with value inputs. For example, set a hub variable and connect a reference to it as the speed in a robot container. The Zero resolves the reference when the container runs. The editor saves the workspace and program ID in browser storage and wraps tasks from the previous editor in a single robot container on first load.

Use **Execution** to submit a valid program, stop the active run or inspect its status. **Messages** continues receiving run events when Execution is hidden. The production files in `dist/` use the [Zero API](../docs/communication-protocol-v1.md#browser-to-zero) on the same origin. To run the development server against a separate Zero API, set its URL before starting webpack.

Choose a workspace preset under **View**. **Beginner** opens Execution, **Student** also opens Messages, and **Developer** opens all three panels. Adjust any panel independently to use a **Custom** layout. Changing the layout leaves the Blockly workspace and any active run intact.

On wider screens, drag the dividers to resize the sidebar and Messages panel. You can also focus a divider with Tab and resize with the arrow keys. Home and End select the minimum and maximum size.

The browser remembers your preset, custom panel visibility, and divider sizes separately from your Blockly program.

Toggle **Focus mode** from the header, the **View** menu, or with **Ctrl+Shift+F**. Press **Esc** to exit. Focus mode gives Blockly the full workspace and restores the previous layout on exit. Reloading starts in the normal layout.

Choose **English** or **Svenska** under **Settings**. The browser remembers the choice, and you can switch while editing a program. See the [M2 specification](../docs/v1.1/m2-internationalisation.md) and [translation guide](../docs/translation-guide.md).

**Messages** shows timestamped run events and raw diagnostics. Filter by System, Debug, or Error, or use **Clear** to empty the local history. The panel retains up to 1,000 events received during the current page session.

**Generated program** shows read-only, formatted JSON with syntax highlighting and line numbers. Fold objects and arrays from the gutter, use **Expand all** or **Collapse all**, or copy the complete JSON with **Copy JSON**. After **Collapse all**, opening a section leaves its nested sections folded.

```sh
SHINY_ROBOTICS_ZERO_URL=http://127.0.0.1:8000 npm start
```

## Manual workspace regression check

1. Start the [Zero simulator](../zero/README.md#start-the-full-chain-for-development). Add an **Execute on robot** block with a **Task** containing a two-second wait. Run it and check that Execution reaches **Completed**.
2. Select **Developer**. Check the timestamped events under **Messages**. Use **Clear** and verify that the same events stay cleared after the next status refresh.
3. Use **Collapse all** in **Generated program**, then expand the root. Nested sections should stay folded. Copy the full JSON and verify that it includes the wait.
4. Drag both dividers and hide a panel through **View**. Reload and verify that the custom layout and program both return. Toggle Focus Mode and exit with **Esc**. The layout and blocks should be restored.
5. Set the wait to ten seconds and run again. Enter and exit Focus Mode during the run, then use **Stop** and verify **Cancelled**. On a narrow window, check that the panels stack and Blockly remains usable.
