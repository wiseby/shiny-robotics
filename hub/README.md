# Shiny Robotics Blockly editor

Build robot programs visually and inspect the generated Program JSON v1 beside the workspace.

```sh
npm ci
npm start
npm run build
npm test
```

`npm start` opens the development server. The production build is written to `dist/`.

Add a Task from the toolbox, then connect motor, wait, and parallel instructions inside its body. Each Task gets an automatic ID based on workspace position, starting with `main`, then `task-2`, `task-3`, and so on. The parallel block always has two branches. A branch may be empty, and the rest of the task follows the parallel operation in the generated steps.

The editor saves Blockly workspace data in browser local storage so block positions and connections can be restored. The Program JSON preview contains the robot instructions defined by the [canonical v1 specification](../docs/program-format-v1.md). The editor shows the preview when both the workspace and generated program pass validation.

| Location | Purpose |
| --- | --- |
| `src/blocks/` and `src/toolbox.js` | Block definitions and toolbox categories |
| `src/generators/program-json.js` | Blockly-to-program conversion |
| `src/validation/` | Workspace checks and independent Program JSON validation |
| `src/serialization.js` | Local workspace persistence |
