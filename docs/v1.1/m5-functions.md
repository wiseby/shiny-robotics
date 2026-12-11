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

## Progress checklist

- [x] **M5.1 Canonical program format** Document definitions, calls, parameter references and compatibility.
- [x] **M5.2 Function validation** Validate definitions, calls, parameter scope and the dependency graph before a run.
- [x] **M5.3 Hub function execution** Add call frames, argument evaluation and robot template resolution.
- [ ] **M5.4 Blockly integration** Add definitions, calls and parameter references with stable identities.
- [ ] **M5.5 Persistence and internationalisation** Verify workspace persistence and English and Swedish language switching.
- [ ] **M5.6 Execution control and diagnostics** Verify execution controls and integrate call chains with diagnostics.
- [ ] **M5.7 Integration and release acceptance** Run end-to-end checks.
