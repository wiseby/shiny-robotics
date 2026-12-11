# v1.1 touch-ups

The [ChatGPT plan](https://chatgpt.com/c/6b19079a-8328-83eb-a11a-b3b3d4516f39)
records the workspace and interface changes.

- [x] **T1 Blockly zoom and scrolling**
- [x] **T2 Outside-click menu dismissal**
- [x] **T3 Frontend palette**
- [x] **T4 Execution controls layout and button colors**

## T1 Blockly zoom and scrolling

The Blockly workspace enables both scrollbars, dragging the canvas, and
mouse-wheel or trackpad scrolling. Use the on-canvas controls, Ctrl+wheel
(Command+wheel on macOS), or pinch to zoom. Initial load and language
switching use the same workspace configuration.

To check the gestures in a browser, place blocks across a wide area of the
canvas. Pan with the wheel, scrollbars, and by dragging the background. Zoom
in and out with the buttons and the modified wheel gesture. Switch languages
and repeat with the same blocks.

## T2 Outside-click menu dismissal

The View and Settings menus close when you click or tap elsewhere, including
on the Blockly canvas. Interacting with controls inside a menu keeps it open.
Opening one header menu also dismisses the other.

To check this, open View, change the workspace preset, then click the canvas.
Open Settings and use its language selector. Click View and confirm Settings
closes as View opens.

## T3 Frontend palette

The editor uses a warm off-white canvas, soft mint surfaces, and a deep teal
header. Menus, panels, and form controls use the same palette. Keyboard focus
has a visible outline on light and dark surfaces. Warning and error messages
keep their labels and distinct colors, and Emergency Stop remains red.

To check the palette, open the Developer preset, switch to Swedish, and tab
through the header, menus, panel controls, and splitters. Check that the
workspace and panels stay legible in Focus Mode and on a narrow window.

## T4 Execution controls layout and button colors

The Raspberry Pi Zero card groups the Hub connection, run state, elapsed
time, and program controls. The Raspberry Pi Pico card groups the robot
connection, robot execution state, and safety latch. Enabled controls use
green for Run, amber for Stop, and blue for Reset. Emergency Stop stays red
in the header, including in Focus Mode or with Execution hidden.

To check the controls, open Execution with the simulator connected. Start
and stop a program, then trigger Emergency Stop and verify Reset becomes
available. Hide Execution and enter Focus Mode to check that Emergency Stop
stays visible.
