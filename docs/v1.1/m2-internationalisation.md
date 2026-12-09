# v1.1 M2 — Internationalisation

Shiny Robotics supports English and Swedish throughout the hub interface. The Settings menu lists languages by their native names. The hub uses the saved browser preference first, then the first supported browser language, then English. Regional browser locales such as `sv-FI` use the corresponding base language.

## Architecture

The hub uses JavaScript dictionaries under `hub/src/i18n`. English supplies fallback strings. Blockly uses its own standard locale resources and reads namespaced project messages for custom blocks, tooltips, dropdown labels and toolbox categories. Program JSON, workspace saves, block and field identifiers, and the Zero and Pico protocols remain language-independent.

A language change serialises the workspace and rebuilds Blockly in place. It restores the block graph, IDs, positions, variables, zoom and viewport. Undo and redo are restored on a best-effort basis. The workspace layout, focus mode, run state and Messages history live outside Blockly. The selector is disabled while a run is active or a start or stop request is in flight.

The language preference is written only after Blockly restores successfully. If the rebuild fails, the hub attempts to reopen the snapshot in the previous language. Denied browser storage leaves the hub usable for the current page.

The execution panel translates known error codes and shows a generic message for unknown codes. Messages retains original diagnostic text and protocol details.

## Acceptance checks

- Resolve Swedish regional browser locales, unsupported locales, invalid preferences and denied storage.
- Switch in both directions without reloading. Verify the interface, toolbox, blocks, tooltips and accessibility labels.
- Switch with an unsaved program and in focus mode. Check saved-file compatibility, generated JSON equivalence, viewport, panel visibility and absence of duplicate listeners.
- Reload and check that the language preference is remembered.
- Check known and unknown execution errors, raw diagnostics and the selector lock during a run.
- Check recovery from a failed rebuild and matching dictionary keys and placeholders.

See the [translation guide](../translation-guide.md) for adding and maintaining translations.
