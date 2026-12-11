# Shiny Robotics Hub Program JSON v1

Hub Program JSON is the contract between the program generator and the Zero interpreter. It is independent of the editor, implementation language, hardware wiring and communication transport. See the [architecture](architecture.md) for the execution model and [Robot Program JSON v1](program-format-v1.md) for the canonical format consumed by the Pico.

## Program structure

```json
{
  "format": "shiny-robotics-hub",
  "version": 1,
  "program_id": "example-program",
  "steps": []
}
```

All four fields shown are required. `format` must be the string `shiny-robotics-hub`, `version` must be the integer `1`, `program_id` must be a non-empty string, and `steps` must be an array. Reject unknown format identifiers and unsupported versions. An empty step array completes immediately.

M5 extends version 1 with an optional `functions` array. An omitted array is equivalent to an empty one. Existing documents that omit `functions` and use the original operations and expressions retain their behavior. Documents using M5 constructs require an M5-capable Hub even though the version stays at `1`. Earlier Hubs can ignore an unused top-level function collection and reject a `call` operation.

The interpreter runs steps in array order. Each operation must complete successfully before the next begins. Nested step arrays follow the same rule. A hub can have one active run, with its own execution position, variables, cancellation state and runtime identity. Browser disconnection has no effect on a run.

## Hub operations

Every step is an object with an `op` string and operation-specific fields. Unknown operations must be rejected.

| `op` | Required fields | Optional fields | Behavior |
| --- | --- | --- | --- |
| `execute_on_robot` | `program` | `outputs` | Resolve and execute one inline robot program. |
| `wait` | `duration_ms` | | Evaluate a non-negative integer duration in milliseconds. Wait using a monotonic clock and allow cancellation. Zero completes immediately. |
| `set_variable` | `name`, `value` | | Evaluate the value and create or replace the named variable. |
| `if` | `condition`, `then` | `else` | Evaluate a boolean condition and execute only the selected step array. An omitted `else` is an empty array. |
| `repeat` | `count`, `steps` | | Evaluate the non-negative integer count once at entry and run the step array that many times. Zero skips the body. |
| `while` | `condition`, `steps` | | Evaluate the boolean condition before each iteration and run the step array while it is true. |
| `call` | `function_id`, `arguments` | | Evaluate arguments in the caller's scope and execute the target function synchronously. |

The loop counts, wait durations, assignment values and conditions accept expressions. The `then`, `else` and loop `steps` fields are literal arrays of hub steps. Nested operations share the run's variable scope. A `while` with literal `true` can run indefinitely. The worker must check for cancellation even in an empty loop body and should avoid busy-spinning.

## Variables and expressions

Each run starts with an empty variable store. A variable is visible throughout that run, including nested branches and loops, and its value is discarded when the run context is released. Names are case-sensitive and must match `[A-Za-z_][A-Za-z0-9_]*` in full. An evaluated reference to an undefined name is a runtime error.

An expression is a scalar literal, a variable reference such as `{"var":"speed"}`, or an operator object. Scalars are integers, finite floats, booleans and strings. Arrays, arbitrary objects, null and non-finite numbers are invalid as scalar values. A binary operator object has `operator`, `left` and `right` fields. Unary `not` has `operator` and `operand`. Operands are expressions and can be nested.

| Operators | Operand and result rules |
| --- | --- |
| `add`, `sub`, `mul`, `div`, `mod` | Require numeric operands and produce numeric results. Division or remainder by zero is an error. Modulo follows Python's convention, with a nonzero remainder having the divisor's sign. |
| `lt`, `lte`, `gt`, `gte` | Require numeric operands and produce a boolean. |
| `eq`, `ne` | Compare values of the same type or an integer with a float. Other type combinations are errors. |
| `and`, `or`, `not` | Require boolean operands and produce a boolean. Evaluate `and` and `or` left first and skip the right operand when the left determines the result. |

Booleans are distinct from numbers. There is no implicit coercion of strings to numbers, values to booleans, or floats to integers. Integer fields require integer values, so `1.5`, `1.0`, `"1"` and `true` are invalid in an integer position. Check value types and ranges at the point of use, including the result of evaluating an expression. A non-finite computed value is a runtime error. Expressions are interpreted as structured data.

## Functions

A function definition requires `id`, `name`, `parameters` and `body`. Each parameter requires `id` and `name`. IDs and names are non-blank strings. Compare them exactly and case-sensitively. Function IDs and names are each unique across the program. Parameter IDs and names are each unique within their function. IDs are stable across renames and parameter reordering. The `parameters` array determines presentation order. The `body` array contains ordinary Hub steps. Both arrays may be empty. Register all definitions before resolving calls, so a call can refer to a definition that appears later.

A call's `function_id` selects the definition by ID. The `arguments` object maps parameter IDs to expressions and must have exactly the declared parameter IDs as keys. Use an empty object for a function with zero parameters. Evaluate arguments in parameter declaration order in the caller's scope before executing any body step. Each call then has its own read-only bindings to those scalar values.

The expression `{"parameter":"amount"}` reads the binding with ID `amount` in the current function. It is valid in that function's expression positions, including nested expressions, call arguments and supported robot template parameters. References from the main sequence or references to a parameter ID absent from the current function fail validation. A caller's frame is accessible to the callee only through the values passed in its arguments. The `var` expression, `set_variable` and robot output bindings continue to address run-wide global variables. A global and a parameter may share a display name.

Functions may call other functions and use every Hub operation. The calling sequence advances only when the function completes. A completed call releases its bindings. Repeated calls create fresh bindings and use the same global store. The registry belongs to the run's program snapshot. The existing run cancellation and failure rules apply throughout the call chain. Failure diagnostics include the failing step path and active function chain when available.

Before execution, check every function body, including unused definitions and unselected branches. Reject unknown functions, missing or unexpected arguments, invalid expressions, out-of-scope parameter references and invalid operations. Build the call graph from the validated steps, including calls inside branches and loops. Reject every cycle and any chain that exceeds the configured maximum depth, including chains in unused definitions. The default limit is 32 active function frames. The main sequence uses zero frames. Enforce the same limit at runtime before entering a function.

### Function example

The call passes the current value of the global `amount`. The function binds that value to its parameter and updates the global `total`.

```json
{
  "format": "shiny-robotics-hub",
  "version": 1,
  "program_id": "count-with-functions",
  "functions": [
    {
      "id": "increase",
      "name": "Increase total",
      "parameters": [{"id": "amount", "name": "Amount"}],
      "body": [
        {
          "op": "set_variable",
          "name": "total",
          "value": {"operator": "add", "left": {"var": "total"}, "right": {"parameter": "amount"}}
        }
      ]
    }
  ],
  "steps": [
    {"op": "set_variable", "name": "total", "value": 0},
    {"op": "set_variable", "name": "amount", "value": 3},
    {"op": "call", "function_id": "increase", "arguments": {"amount": {"var": "amount"}}},
    {"op": "call", "function_id": "increase", "arguments": {"amount": 2}}
  ]
}
```

The resulting global `total` is `5`. Each independent edit below makes the document invalid.

| Edit | Validation failure |
| --- | --- |
| Change either call's arguments to `{}` | Missing argument `amount` |
| Add a key `extra` to an arguments object | Unknown parameter `extra` |
| Remove the definition and keep the calls | Unknown function `increase` |
| Use `{"parameter":"amount"}` as the first call's argument | Parameter reference in the main sequence |
| Move the second call into the function body | Direct recursion |
| Insert the second call into a robot step array | Unsupported robot operation `call` |

## Robot containers

`execute_on_robot.program` is an inline Robot Program JSON v1 object or a template for one. Only the values of the robot operation parameters `motor`, `speed` and `duration_ms`, where defined for that operation, may contain hub variable references or expressions. This includes parameter values inside robot parallel branches. All structural fields, including format, version, program and task IDs, operation names, task arrays and branch definitions, are literal robot-format data.

When the interpreter reaches a container, it evaluates the template against the current global variables and current function's parameters, if any, and constructs a fresh robot program. Repeated invocations resolve against current values without changing the saved template. Robot steps and parallel branches use only robot operations. The hub validates the resolved program against the robot format and known capabilities, uploads it, waits for acceptance, requests execution, then monitors it to a terminal outcome. Only successful completion and successful processing of any output bindings advance the hub sequence.

### Result bindings

The optional `outputs` object maps named robot results to destination hub variables. For example, `"outputs": {"distance_cm":"distance"}` requests that the result named `distance_cm` be assigned to `distance`. Destination names must follow the variable naming rules and be unique within the map. Omitting `outputs` requests no bindings.

After successful robot execution, the hub must verify that every mapped result exists and has a supported scalar type. All mapped values are checked before any destination variable is created or replaced. A missing or invalid mapped result fails the run without applying any bindings from that invocation. Unmapped results have no effect on variables. Robot Program JSON v1 has no sensor sampling or named result production. Those features need a separate robot-side extension.

## Validation

1. **Before the hub run.** Validate the full hub document, all operation and expression shapes, field types, literal values and output maps. Recursively validate every nested sequence, including branches that may never execute. Check each robot template against robot v1 structure, supported operations and literal parameter constraints. A valid expression shape may stand in for a literal only in a supported parameter position. Template validation can check literal fields without a run context. It defers expression evaluation and checks on the resulting values until invocation.
2. **Before each upload.** Evaluate the template inputs and validate the entire concrete robot program against robot v1 and the target's known capabilities. For example, an integer variable equal to `150` is valid in the hub store but invalid as a motor speed, whose range is 0 through 100. Reject undefined references, type errors and invalid values before transmission.
3. **On the Pico.** Independently validate the uploaded canonical robot program before local execution.

Runtime checks apply to evaluated values. An operand skipped by short-circuit evaluation or a step in an unselected branch can still fail structural validation before the run. Implementations must bound document size, nesting depth and expression complexity. Exact limits are implementation configuration.

## Runtime failures and cancellation

Any runtime failure, including a rejected upload, a failed robot execution, a communication timeout or invalid required results, aborts the entire run. Stop dispatching steps, request cancellation of any active robot invocation, attempt to bring the robot to a safe state and report the failure. Include the program and run identifiers, the failing step path (including nested steps), and an actionable reason. A robot failure should retain available task and branch context.

Cancellation is requested externally. Once the worker observes cancellation, it must stop dispatching hub operations and avoid starting a container that has only been uploaded. During an active or possibly started invocation, it must attempt remote cancellation and use bounded communication waits. Check cancellation between steps, at loop iteration boundaries and during hub waits and robot interactions. A cancelled invocation must not apply output bindings. Report explicit cancellation separately from runtime failure and preserve uncertainty about the robot's state if the link is lost. The [architecture](architecture.md#open-decisions) records the open motor boundary and watchdog policies.

## Identifiers

| Identifier | Scope |
| --- | --- |
| `program_id` | Saved hub or robot program definition. |
| `run_id` | One hub run, generated by the hub. |
| `execution_id` | One robot container invocation, generated by the hub. Each loop invocation gets a fresh identity. |
| `request_id` | One logical communication request, managed by the protocol handler. |

Of the identifiers in this table, only `program_id` belongs in program documents. Function and parameter IDs belong to the saved Hub document. A retransmission must not create another container invocation. The protocol defines how requests and invocations are correlated.

## Example

The Zero resolves motor speeds of 30, 50 and 70 in order. Each invocation explicitly stops the motor before the Zero's one-second wait and the next iteration.

```json
{
  "format": "shiny-robotics-hub",
  "version": 1,
  "program_id": "progressive-speed-test",
  "steps": [
    { "op": "set_variable", "name": "speed", "value": 30 },
    {
      "op": "repeat",
      "count": 3,
      "steps": [
        {
          "op": "execute_on_robot",
          "program": {
            "format": "shiny-robotics",
            "version": 1,
            "program_id": "motor-test",
            "tasks": [
              {
                "id": "main",
                "steps": [
                  { "op": "motor.set_speed", "motor": 0, "speed": { "var": "speed" } },
                  { "op": "motor.forward", "motor": 0 },
                  { "op": "wait", "duration_ms": 2000 },
                  { "op": "motor.stop", "motor": 0 }
                ]
              }
            ]
          }
        },
        { "op": "wait", "duration_ms": 1000 },
        {
          "op": "set_variable",
          "name": "speed",
          "value": { "operator": "add", "left": { "var": "speed" }, "right": 20 }
        }
      ]
    }
  ]
}
```

## Scope

Hub v1 excludes concurrent hub tasks, asynchronous robot containers, automatic segmentation, dynamic robot selection, persistent or cross-hub variables, arbitrary executable code and programmable error recovery. M5 functions are synchronous procedures with required, read-only inputs. Return values, local variables, overloading, recursion and robot-side functions are outside M5. Robot concurrency within a container remains governed by Robot Program JSON v1.
