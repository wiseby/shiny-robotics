# v1.1 M5 — Functions

The [approved design](https://chatgpt.com/c/6b191647-2790-83eb-8a87-f141fad8f1ef)
adds reusable Hub procedures with required inputs. Function calls share the
run's global variables and have their own read-only parameter bindings.
Calls are synchronous. Nested calls are supported up to the configured depth
limit of 32 by default, and validation rejects recursion.

## M5.1 — Canonical program format

The [Hub Program JSON contract](../hub-program-format-v1.md#functions)
defines optional `functions`, the `call` operation, and the `parameter`
expression. The format version stays at 1. Existing programs retain their
behavior, while documents using functions require an M5-capable Hub.

Function and parameter identifiers are independent of their display names.
Names and IDs use exact, case-sensitive equality within their documented
scopes. Argument objects bind by ID. Expressions are evaluated in declaration
order before entering the callee. Robot template expressions resolve on the
Hub before upload to the Pico.

M5.1 publishes the format. M5.2 adds Hub validation for that contract.

## Acceptance checks

| Check | Expected result |
| --- | --- |
| Read the original format example | A document without `functions` uses the existing version and operations. |
| Read the function example | Required inputs bind by ID and the two calls update the global total to 5. |
| Review invalid variants | The contract identifies missing and unknown arguments, a deleted definition, an out-of-scope reference, recursion, and a call in a robot step array. |
| Review runtime boundaries | The contract defines static and runtime depth limits, frame scope, cancellation and robot template resolution. |

## M5.2 — Function validation

The Hub validates every definition and nested step before creating a run.
Validation errors use the existing `INVALID_PROGRAM` code and point to the
relevant field with a JSON Pointer. The call graph includes unused functions.
The validator detects cycles and checks the longest call chain against the
configured limit, which defaults to 32. The submission path reports validation
errors for malformed function programs and rejects execution of valid function
programs at this stage. M5.3 removes that temporary execution gate.

## M5.3 — Hub function execution

The worker builds the function registry from its run snapshot. Each call
evaluates required arguments in the caller's scope and declaration order,
then executes the function body with its own parameter frame and the run's
shared global variables. The caller resumes when the callee completes.
Frames release on completion, cancellation or failure. Step paths inside
functions point to the definition body in the canonical document.

Set `SHINY_ROBOTICS_MAX_CALL_DEPTH` to a positive integer to configure both
validation and the runtime guard. The default is 32 frames. Robot dispatch
resolves expressions in the current frame and sends ordinary Robot Program
JSON v1 to the Pico. The worker uses the existing heartbeat, Stop and
shutdown paths while executing function bodies.

The Zero tests cover nested calls, ordered argument evaluation, repeated
calls, global assignments, resolved parallel robot payloads, configured
depth enforcement and Stop during a nested function. Blockly and dedicated
function diagnostics are tracked in later M5 tasks.

## M5.4 — Blockly integration

The Functions category offers a root definition block and generates call and
parameter blocks for definitions in the workspace. A definition's mutator
lets users add, rename, reorder and remove parameters. Hub statements connect
inside function bodies, and parameter blocks work in Hub expressions and
supported robot template inputs. Call statements connect only to Hub stacks.

The installed Blockly package's legacy procedure blocks resolve calls by
name and model parameters as Blockly variables. Custom blocks use Blockly's
mutator, connection and serialization APIs to support stable IDs and
read-only, function-scoped parameter references. Renaming or reordering
preserves connected arguments. Deleting a definition keeps its calls and
their arguments so Undo restores their links. Removing a parameter leaves
its connected argument loose and flags references that still use it.
Duplicating a definition gives the copy and its parameters new IDs and
remaps its local references. Give the copy a unique name before running.

The generator keeps definitions separate from the main sequence and rejects
unknown calls, missing arguments, duplicate names, recursive calls and
out-of-scope parameter references before enabling Run. Blockly tests cover
generation, editing and Undo, including the rendered mutator and flyout.
M5.5 covers the full workspace persistence and language-switching checks.

### M5.4 follow-up — Robot functions

The approved follow-up adds **Define robot function** and **Call robot
function** to the Functions toolbox. Put motor, timing and parallel blocks
directly in the definition. Place its call in a Robot Task, a parallel branch
or another robot function. For example, define **Turn right** with a
`duration` parameter, use the parameter in a robot wait between movement
and stop blocks, and call it from a Robot Task with `500`.

Robot functions use the same persistent IDs, signature editor and read-only
parameter blocks as Hub functions. The Blockly generator substitutes arguments
at their points of use and expands calls into the enclosing robot step array.
Global references and parameters supplied by an enclosing Hub function
resolve through the existing Hub robot template rules. Robot function
definitions and calls are workspace constructs. The generated Hub document
uses the original Robot Program JSON v1 operations, so the Zero API, transport
and Pico firmware use the existing execution path.

The generator checks missing inputs, unresolved calls, recursive definitions,
expanded nesting and expansion size. Robot parallel branches retain their
existing nesting restriction after expansion.

### M5.4 follow-up — Robot function local variables

The Functions toolbox provides **Set local variable** and **Get local
variable** blocks. Use the same name on both blocks and set a value before
reading it. Inside **Slowly increase speed**, set local `speed` to the starting
speed parameter, use **Get local variable speed** in a value-input motor
block, then set `speed` to its current value plus an increment before the
next motor command.

Each robot function call starts with an empty local scope. Reassignment
changes subsequent reads. Each parallel branch starts with a copy of the
values set before the split, and branch assignments stay within that branch.
Nested calls receive their arguments and start their own local scope.
Local values are expressions resolved through the existing robot template
path. Blockly expands Set and Get into the values used by robot operations.
The blocks persist through the existing workspace serializer and have English
and Swedish labels and validation messages.

## M5.5 — Persistence and internationalisation

Browser reload and language switching share the same Blockly block restore
path. It reconciles calls and parameter references after the full workspace
loads. The existing browser storage format and robot-only workspace migration
support both pre-M5 and M5 workspaces. Definitions are generated in stable ID
order so restoring root blocks in a different order produces the same Hub JSON.

English and Swedish labels, help text and warnings are rebuilt for the selected
language. User-entered names, stable IDs, parameter order and connected
argument values survive the change. Unresolved calls and parameter references
retain their IDs and saved labels and show localized warnings. Language
switching also preserves the live Undo history, so a deleted definition can
still be restored after switching.

Tests exercise the browser storage and rendered workspace restore paths,
including an English–Swedish round trip, reload with dangling references,
Undo across a language switch and migration of a robot-only save.

## Progress checklist

- [x] **M5.1 Canonical program format** Document definitions, calls, parameter references and compatibility.
- [x] **M5.2 Function validation** Validate definitions, calls, parameter scope and the dependency graph before a run.
- [x] **M5.3 Hub function execution** Add call frames, argument evaluation and robot template resolution.
- [x] **M5.4 Blockly integration** Add definitions, calls and parameter references with stable identities.
  - [x] **M5.4 follow-up** Add robot function definitions and calls inside Robot Tasks.
  - [x] **M5.4 follow-up** Add per-call local variables to robot functions.
- [x] **M5.5 Persistence and internationalisation** Verify workspace persistence and English and Swedish language switching.
- [ ] **M5.6 Execution control and diagnostics** Verify execution controls and integrate call chains with diagnostics.
- [ ] **M5.7 Integration and release acceptance** Run end-to-end checks.

## Deferred review follow-ups

- [ ] **Function call diagnostics (M5.6)** Show the active Hub function chain
  with the failing step in the execution panel and Messages. Verify Stop and
  E-stop during nested calls.
- [ ] **Blockly call-depth validation** Surface the Zero's effective call-depth
  limit before enabling Run. Blockly currently generates a 33-function chain
  that the Zero rejects at its default limit of 32.
- [ ] **Release acceptance (M5.7)** Run a saved Blockly program through the
  simulator and a physical Pico. Verify browser reload, Stop, E-stop, Reset,
  and link loss, then record the results here.
