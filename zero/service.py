"""Single-run service and background hub interpreter."""

import logging
import time
from collections import deque
from copy import deepcopy
from dataclasses import dataclass, field
from datetime import datetime, timezone
from threading import Condition, Event, Thread
from uuid import uuid4

from .pico import ROBOT_STATES, TERMINAL, decode_line, encode_line
from .programs import (
    MAX_CALL_DEPTH, ProgramError, boolean, evaluate, nonnegative_integer, pointer,
    resolve_robot, scalar, validate_hub,
)

LOGGER = logging.getLogger(__name__)

EXECUTION_TRANSITIONS = {
    "IDLE": {"PREPARING", "FAULT"},
    "PREPARING": {"RUNNING", "STOPPING", "FAULT"},
    "RUNNING": {"STOPPING", "COMPLETED", "FAULT"},
    "STOPPING": {"IDLE", "FAULT"},
    "COMPLETED": {"PREPARING", "FAULT"},
    "FAULT": {"IDLE"},
    "ESTOP": {"IDLE"},
}
ACTIVE_EXECUTION_STATES = {"PREPARING", "RUNNING", "STOPPING"}
DIAGNOSTIC_LIMIT = 100


def utc_timestamp():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


class Cancelled(Exception):
    pass


@dataclass
class Run:
    program: dict
    run_id: str = field(default_factory=lambda: uuid4().hex)
    state: str = "accepted"
    step_path: str | None = None
    robot_execution: dict | None = None
    error: dict | None = None
    stop: Event = field(default_factory=Event)
    events: deque = field(default_factory=lambda: deque(maxlen=100))
    event_sequence: int = 0
    accepted_at: float = field(default_factory=time.monotonic)
    finished_at: float | None = None

    def record(self, kind, message):
        self.event_sequence += 1
        self.events.append({
            "seq": self.event_sequence, "kind": kind, "message": message,
            "step_path": self.step_path,
            "timestamp": utc_timestamp(),
        })
        return self.events[-1]["timestamp"]

    def snapshot(self):
        return {
            "run_id": self.run_id, "program_id": self.program["program_id"], "state": self.state,
            "step_path": self.step_path, "robot_execution": deepcopy(self.robot_execution),
            "elapsed_ms": int(((self.finished_at or time.monotonic()) - self.accepted_at) * 1000),
            "error": deepcopy(self.error), "events": deepcopy(list(self.events)),
        }


class RunService:
    def __init__(self, transport, motor_ids=(0, 1), *, request_timeout=1.0, retries=1, poll_interval=0.25,
                 heartbeat_interval=0.25, communication_timeout=1.0, max_call_depth=MAX_CALL_DEPTH):
        self.transport = transport
        self.motor_ids = frozenset(motor_ids)
        self.request_timeout = request_timeout
        self.retries = retries
        self.poll_interval = poll_interval
        if not 0 < heartbeat_interval < communication_timeout:
            raise ValueError("Heartbeat interval must be positive and below the communication timeout")
        self.heartbeat_interval = heartbeat_interval
        self.communication_timeout = communication_timeout
        if type(max_call_depth) is not int or max_call_depth < 1:
            raise ValueError("Maximum function call depth must be a positive integer")
        self.max_call_depth = max_call_depth
        self.next_heartbeat = 0
        self.last_heartbeat = None
        self.supervision_started = time.monotonic()
        self.condition = Condition()
        self.hub_instance_id = uuid4().hex
        self.diagnostic_events = deque(maxlen=DIAGNOSTIC_LIMIT)
        self.diagnostic_sequence = 0
        self.diagnostic_link = "unknown"
        self.run = None
        self.execution_state = "IDLE"
        self.pico_link = "unknown"
        self.safety_latch = None
        self.control_operation = None
        self.control_error = None
        self.request_prefix = uuid4().hex
        self.execution_id = 0
        self.request_id = 0
        self.closing = False
        self.worker = Thread(target=self.work, name="hub-interpreter")

    def start(self):
        self.worker.start()

    def close(self):
        with self.condition:
            self.closing = True
            if self.execution_state in ACTIVE_EXECUTION_STATES:
                self.request_stop(self.run)
            self.condition.notify()
        self.worker.join()

    def snapshot(self):
        with self.condition:
            return {
                "execution_state": self.execution_state, "pico_link": self.pico_link,
                "run": self.run.snapshot() if self.run else None,
                "safety_latch": self.safety_latch,
                "robot_connected": self.robot_connected(),
                "control_pending": self.control_operation is not None,
                "control_error": deepcopy(self.control_error),
                "diagnostics": {
                    "hub_instance_id": self.hub_instance_id,
                    "events": deepcopy(list(self.diagnostic_events)),
                },
            }

    def record_diagnostic(self, kind, message, *, severity="info", run=None, error=None,
                          timestamp=None, details=None):
        # Callers hold the condition so events and the associated state publish together.
        self.diagnostic_sequence += 1
        self.diagnostic_events.append({
            "seq": self.diagnostic_sequence,
            "timestamp": timestamp or utc_timestamp(),
            "severity": severity,
            "code": kind,
            "message": message,
            "run_id": run.run_id if run else None,
            "robot_execution_id": run.robot_execution["execution_id"] if run and run.robot_execution else None,
            "step_path": (error and error["step_path"]) or (run.step_path if run else None),
            "robot_step_path": error["robot_step_path"] if error else None,
            "error_code": error["code"] if error else None,
            "details": details,
        })

    def record_run(self, run, kind, message, **diagnostic):
        timestamp = run.record(kind, message)
        self.record_diagnostic(kind, message, run=run, timestamp=timestamp, **diagnostic)

    def record_link(self, link, run):
        if link == self.diagnostic_link:
            return
        previous = self.diagnostic_link
        self.diagnostic_link = link
        if link == "ok":
            self.record_diagnostic("pico_connected", "Pico connection verified", run=run,
                                   details={"previous_link": previous})
        else:
            self.record_diagnostic("pico_unreachable", "Pico connection unavailable",
                                   severity="warning", run=run, details={"previous_link": previous})

    def reject_control(self, operation, code, message, *, run_id=None):
        error = ProgramError(code, message)
        self.record_diagnostic(f"{operation}_rejected", message, severity="error",
                               error=error.detail, details={"requested_run_id": run_id} if run_id else None)
        raise error

    def robot_connected(self):
        return (
            self.pico_link == "ok" and self.last_heartbeat is not None
            and time.monotonic() - self.last_heartbeat < self.communication_timeout
        )

    def heartbeat(self, run=None, *, force=False):
        now = time.monotonic()
        if not force and now < self.next_heartbeat:
            return
        self.next_heartbeat = now + self.heartbeat_interval
        fault = None
        try:
            response = self.request(None, "heartbeat", cleanup=True, system=True)
        except ProgramError:
            with self.condition:
                if time.monotonic() - (self.last_heartbeat or self.supervision_started) >= self.communication_timeout:
                    fault = "COMM_TIMEOUT"
        else:
            with self.condition:
                now = time.monotonic()
                previous_heartbeat = self.last_heartbeat
                self.last_heartbeat = now
                self.record_link("ok", run)
                self.execution_id = max(self.execution_id, response["retained_execution_id"])
                fault = self.safety_latch
                orphaned = previous_heartbeat is None and response["retained_state"] in ("ready", "running")
                if not fault and now - (previous_heartbeat or self.supervision_started) >= self.communication_timeout:
                    fault = "COMM_TIMEOUT"
                if self.execution_state == "ESTOP" and self.safety_latch != "ESTOP_ACTIVE":
                    self.control_operation = "estop"
            if orphaned:
                fault = fault or "RESET_REQUIRED"
                try:
                    self.request(None, "shutdown", cleanup=True, system=True)
                except ProgramError:
                    LOGGER.warning("Could not confirm shutdown of the retained Pico invocation")
        if not fault:
            return
        error = ProgramError(fault, "Robot safety recovery requires explicit reset")
        if run is not None:
            raise error
        with self.condition:
            if self.execution_state in ("IDLE", "COMPLETED"):
                self.transition("FAULT")
                self.control_error = error.detail
                self.record_diagnostic("safety_fault", error.detail["message"],
                                       severity="error", error=error.detail)

    def transition(self, state):
        # Callers hold the condition so lifecycle and run snapshots agree.
        if state != "ESTOP" and state not in EXECUTION_TRANSITIONS[self.execution_state]:
            raise RuntimeError(f"Invalid execution transition {self.execution_state} -> {state}")
        self.execution_state = state

    def submit(self, program):
        program = deepcopy(program)
        validate_hub(program, self.motor_ids, max_call_depth=self.max_call_depth)
        with self.condition:
            if self.closing or self.execution_state in ACTIVE_EXECUTION_STATES:
                raise ProgramError("RUN_ACTIVE", "The interpreter is already occupied")
            if self.execution_state in ("FAULT", "ESTOP"):
                raise ProgramError(
                    "ESTOP_ACTIVE" if self.execution_state == "ESTOP" else "RESET_REQUIRED",
                    "Reset is required before starting another run",
                )
            if not self.robot_connected() or self.safety_latch is not None:
                raise ProgramError("ROBOT_UNAVAILABLE", "Robot connection and safety state are not verified")
            self.run = Run(program)
            self.transition("PREPARING")
            self.record_run(self.run, "accepted", "Program accepted")
            self.condition.notify()
            return self.snapshot()

    def stop_run(self, run_id):
        with self.condition:
            run = self.run
            if run is None or run.run_id != run_id:
                self.reject_control("stop", "RUN_NOT_FOUND", "Run ID does not match the retained run",
                                    run_id=run_id)
            if self.execution_state not in ACTIVE_EXECUTION_STATES:
                return 200, self.snapshot()
            self.request_stop(run)
            return 202, self.snapshot()

    def emergency_stop(self):
        with self.condition:
            interrupted_run = None
            if self.execution_state in ACTIVE_EXECUTION_STATES:
                interrupted_run = self.run
                self.run.stop.set()
                self.run.state = "cancelled"
                self.run.finished_at = time.monotonic()
                self.run.record("estop", "Emergency stop requested")
            self.record_diagnostic("estop", "Emergency stop requested",
                                   severity="warning", run=interrupted_run)
            self.transition("ESTOP")
            self.control_operation = "estop"
            self.control_error = None
            self.condition.notify()
            return self.snapshot()

    def reset(self):
        with self.condition:
            if self.execution_state not in ("FAULT", "ESTOP") or self.control_operation:
                self.reject_control("reset", "RESET_FAILED", "Reset is unavailable in the current state")
            if not self.robot_connected():
                self.reject_control("reset", "ROBOT_UNAVAILABLE", "Robot connection is not verified")
            self.control_operation = "reset"
            self.control_error = None
            self.condition.notify()
            return self.snapshot()

    def perform_control(self, operation):
        error = None
        try:
            response = self.request(None, operation, cleanup=True, system=True)
            expected = "ESTOP_ACTIVE" if operation == "estop" else None
            if response["safety_latch"] != expected:
                raise ProgramError("PROTOCOL_ERROR", "Robot returned an unexpected safety latch")
        except ProgramError as exc:
            code = "RESET_FAILED" if operation == "reset" else exc.detail["code"]
            error = ProgramError(code, exc.detail["message"]).detail
        with self.condition:
            if self.control_operation != operation:
                return
            self.control_operation = None
            self.control_error = error
            if error is not None:
                self.record_diagnostic(f"{operation}_failed", error["message"], severity="error", error=error)
            else:
                self.record_diagnostic(f"{operation}_confirmed", f"Pico confirmed {operation}",
                                       details={"safety_latch": response["safety_latch"]})
            if operation == "reset" and error is None:
                self.transition("IDLE")

    def request_stop(self, run):
        if not run.stop.is_set():
            self.transition("STOPPING")
            run.stop.set()
            run.state = "stopping"
            self.record_run(run, "stop_requested", "Stop requested")

    def work(self):
        while True:
            with self.condition:
                self.condition.wait_for(
                    lambda: self.closing or self.control_operation
                    or self.execution_state in ACTIVE_EXECUTION_STATES,
                    timeout=max(0, self.next_heartbeat - time.monotonic()),
                )
                operation = self.control_operation
                active = self.execution_state in ACTIVE_EXECUTION_STATES
                run = self.run
                if not operation and self.closing and not active:
                    return
            if operation:
                self.perform_control(operation)
            elif active:
                self.execute(run)
            else:
                self.heartbeat()

    def update(self, run, state, *, path=None):
        with self.condition:
            self.check_stop(run)
            run.state = state
            if path is not None:
                run.step_path = path

    @staticmethod
    def check_stop(run):
        if run.stop.is_set():
            raise Cancelled

    def execute(self, run):
        error = None
        shutdown_error = None
        try:
            with self.condition:
                self.check_stop(run)
                self.transition("RUNNING")
                run.state = "running"
                self.record_diagnostic("running", "Run started", run=run)
            self.execute_steps(run)
        except Cancelled:
            pass
        except ProgramError as exc:
            error = exc.detail
        except Exception:
            LOGGER.exception("Unexpected interpreter failure")
            error = ProgramError("INTERNAL_ERROR", "Interpreter failed unexpectedly", run.step_path).detail

        with self.condition:
            emergency = self.execution_state == "ESTOP"
        if not emergency:
            try:
                self.stop_robot(run)
            except ProgramError as exc:
                shutdown_error = exc.detail
                if error is None or run.stop.is_set():
                    error = ProgramError("STOP_TIMEOUT", exc.detail["message"], run.step_path).detail

        with self.condition:
            if run.finished_at is None:
                run.finished_at = time.monotonic()
            if self.execution_state == "ESTOP":
                run.state = "cancelled"
            elif run.stop.is_set() and error is None:
                self.transition("IDLE")
                run.state = "cancelled"
                self.record_run(run, "cancelled", "Run cancelled", details={"shutdown_confirmed": True})
            elif error:
                self.transition("FAULT")
                run.state = "failed"
                run.error = error
                self.record_run(run, "failed", error["message"], severity="error", error=error,
                                details={"shutdown_error": shutdown_error} if shutdown_error else None)
            else:
                self.transition("COMPLETED")
                run.state = "completed"
                run.step_path = None
                self.record_run(run, "completed", "Run completed", details={"shutdown_confirmed": True})

    def execute_steps(self, run):
        variables = {}
        functions = {
            definition["id"]: (definition, f"/functions/{index}/body")
            for index, definition in enumerate(run.program.get("functions", []))
        }
        # A suspended caller resumes only after its callee's steps are exhausted.
        frames = [self.steps(run, run.program["steps"], variables, "/steps", None)]
        while frames:
            self.check_stop(run)
            invocation = next(frames[-1], None)
            if invocation is None:
                frames.pop()
                continue
            step, path, caller_parameters = invocation
            if len(frames) - 1 >= self.max_call_depth:
                raise ProgramError("CALL_DEPTH_EXCEEDED",
                                   f"Maximum function call depth is {self.max_call_depth}", path)
            definition, body_path = functions[step["function_id"]]
            arguments_path = f"{path}/arguments"
            bindings = {}
            for parameter in definition["parameters"]:
                parameter_id = parameter["id"]
                bindings[parameter_id] = evaluate(step["arguments"][parameter_id], variables,
                                                  pointer(arguments_path, parameter_id),
                                                  parameters=caller_parameters)
            frames.append(self.steps(run, definition["body"], variables, body_path, bindings))

    def steps(self, run, steps, variables, path, parameters):
        for index, step in enumerate(steps):
            location = pointer(path, index)
            self.heartbeat(run)
            self.update(run, "running", path=location)
            op = step["op"]
            if op == "call":
                yield step, location, parameters
            elif op == "set_variable":
                variables[step["name"]] = evaluate(step["value"], variables, f"{location}/value",
                                                    parameters=parameters)
            elif op == "wait":
                field_path = f"{location}/duration_ms"
                value = evaluate(step["duration_ms"], variables, field_path, parameters=parameters)
                duration = nonnegative_integer(value, field_path)
                if duration:
                    self.update(run, "waiting")
                    self.wait_ms(run, duration)
                    self.update(run, "running")
            elif op == "if":
                field_path = f"{location}/condition"
                condition = evaluate(step["condition"], variables, field_path, parameters=parameters)
                branch = "then" if boolean(condition, field_path) else "else"
                yield from self.steps(run, step.get(branch, []), variables, f"{location}/{branch}", parameters)
            elif op in ("repeat", "while"):
                yield from self.loop(run, step, variables, location, parameters)
            else:
                self.container(run, step, variables, location, parameters)

    def wait_ms(self, run, duration):
        deadline = time.monotonic_ns() + duration * 1_000_000
        while (remaining := deadline - time.monotonic_ns()) > 0:
            self.heartbeat(run)
            run.stop.wait(min(remaining / 1_000_000_000, self.heartbeat_interval))
            self.check_stop(run)

    def loop(self, run, step, variables, path, parameters):
        count = None
        if step["op"] == "repeat":
            count_path = f"{path}/count"
            value = evaluate(step["count"], variables, count_path, parameters=parameters)
            count = nonnegative_integer(value, count_path)
        condition_path = f"{path}/condition"
        while count != 0:
            self.heartbeat(run)
            self.update(run, "running", path=path)
            if count is None:
                condition = evaluate(step["condition"], variables, condition_path, parameters=parameters)
                if not boolean(condition, condition_path):
                    return
                if not step["steps"]:
                    run.stop.wait(0.01)
            else:
                if not step["steps"]:
                    return
                count -= 1
            yield from self.steps(run, step["steps"], variables, f"{path}/steps", parameters)

    def container(self, run, step, variables, path, parameters):
        program = resolve_robot(step["program"], variables, path, self.motor_ids, parameters=parameters)
        with self.condition:
            self.update(run, "waiting_for_robot")
            self.execution_id += 1
            run.robot_execution = {"execution_id": self.execution_id, "state": "unknown"}

        response = self.request(run, "upload", program=program)
        if response["state"] != "ready":
            raise ProgramError("PROTOCOL_ERROR", "Upload did not return ready", path)
        response = self.start_robot(run)
        with self.condition:
            self.record_diagnostic("container_started", "Pico acknowledged robot container start",
                                   run=run, details={"state": response["state"]})
        while response["state"] == "running":
            run.stop.wait(min(self.poll_interval, self.heartbeat_interval))
            response = self.request(run, "status")
        if response["state"] == "failed":
            failure = response["error"]
            raise ProgramError("ROBOT_RUNTIME_ERROR", failure["message"], path, failure["step_path"])
        if response["state"] != "completed":
            raise ProgramError("PROTOCOL_ERROR", f"Unexpected robot state {response['state']}", path)

        bindings = self.bindings(step.get("outputs", {}), response["results"], path)
        with self.condition:
            self.check_stop(run)
            variables.update(bindings)
            self.record_run(run, "container_finished", "Robot container finished")
            run.state = "running"

    @staticmethod
    def bindings(outputs, results, path):
        bindings = {}
        for result, name in outputs.items():
            field_path = pointer(f"{path}/outputs", result)
            if result not in results:
                raise ProgramError("MISSING_RESULT", f"Robot did not return {result!r}", field_path)
            if not scalar(results[result]):
                raise ProgramError("INVALID_RESULT", f"Robot result {result!r} is not a scalar", field_path)
            bindings[name] = results[result]
        return bindings

    def start_robot(self, run):
        for attempt in range(2):
            try:
                return self.request(run, "start", announce_start=attempt == 0)
            except ProgramError as exc:
                if exc.detail["code"] != "COMMUNICATION_TIMEOUT":
                    raise
            response = self.request(run, "status")
            if response["state"] != "ready":
                return response
        raise ProgramError("COMMUNICATION_TIMEOUT", "Could not establish that the robot started", run.step_path)

    def stop_robot(self, run):
        response = self.request(run, "shutdown", cleanup=True, system=True)
        if response["state"] not in TERMINAL:
            self.observe(run, "ok", "unknown")
            raise ProgramError("STOP_TIMEOUT", "Robot did not confirm shutdown", run.step_path)

    def observe(self, run, link, state=None):
        with self.condition:
            self.pico_link = link
            if link == "unreachable" or self.robot_connected():
                active_run = self.run if self.execution_state in ACTIVE_EXECUTION_STATES else None
                self.record_link(link, run or active_run)
            if state is not None and run is not None and run.robot_execution is not None:
                run.robot_execution["state"] = state

    def request(self, run, op, *, cleanup=False, announce_start=False, system=False, **fields):
        self.request_id += 1
        request_id = f"{self.request_prefix}-{self.request_id}"
        execution_id = 0 if system else run.robot_execution["execution_id"]
        run_id = run.run_id if run else None
        path = run.step_path if run else None
        line = encode_line({
            "version": 1, "request_id": request_id, "execution_id": execution_id,
            **({"run_id": run_id} if run_id else {}), "op": op, **fields,
        })
        attempts = 1 if op in ("start", "heartbeat") else self.retries + 1
        for _ in range(attempts):
            if op == "shutdown" and run is not None and self.execution_state == "ESTOP":
                raise ProgramError("ESTOP_ACTIVE", "Emergency stop takes priority", path)
            if not cleanup:
                self.check_stop(run)
                self.heartbeat(run, force=op == "upload" and len(line) > 2048)
                with self.condition:
                    # This check authorizes the following transmission, including Start.
                    self.check_stop(run)
                    if announce_start:
                        run.record("container_started", "Robot container started")
            try:
                budget = (
                    self.communication_timeout - self.heartbeat_interval
                    if op == "upload" else self.heartbeat_interval
                )
                replies = self.transport.exchange(line, min(self.request_timeout, budget))
                for reply in replies:
                    response = decode_line(reply)
                    if (response.get("request_id") != request_id
                            or response.get("execution_id") != execution_id
                            or response.get("run_id") != run_id):
                        continue
                    return self.accept_response(run, response, path)
            except (TimeoutError, OSError):
                pass
            except (ValueError, RecursionError) as exc:
                self.observe(run, "unreachable", "unknown")
                raise ProgramError("PROTOCOL_ERROR", "Invalid robot response", path) from exc
        self.observe(run, "unreachable", "unknown")
        raise ProgramError("COMMUNICATION_TIMEOUT", f"Robot did not answer {op}", path)

    def accept_response(self, run, response, path):
        state = response.get("state")
        ok = response.get("ok")
        failure = response.get("error")
        results = response.get("results")
        valid_error = (
            isinstance(failure, dict) and isinstance(failure.get("code"), str)
            and isinstance(failure.get("message"), str) and "step_path" in failure
            and (failure["step_path"] is None or isinstance(failure["step_path"], str))
        )
        if response["execution_id"] == 0:
            retained_id = response.get("retained_execution_id")
            if (
                type(retained_id) is not int or retained_id < 0
                or "retained_state" not in response
                or (response["retained_state"] is not None
                    and (not isinstance(response["retained_state"], str) or response["retained_state"] not in ROBOT_STATES))
                or "safety_latch" not in response
                or response["safety_latch"] not in (None, "ESTOP_ACTIVE", "COMM_TIMEOUT")
            ):
                self.observe(run, "unreachable", "unknown")
                raise ProgramError("PROTOCOL_ERROR", "Invalid robot safety status", path)
            with self.condition:
                self.safety_latch = response["safety_latch"]
        if type(response.get("version")) is int and response["version"] == 1 and type(response["execution_id"]) is int:
            if ok is False and valid_error:
                self.observe(run, "ok")
                raise ProgramError("ROBOT_REJECTED", f"{failure['code']}: {failure['message']}",
                                   path, failure["step_path"])
            if (ok is True and isinstance(state, str) and state in ROBOT_STATES
                    and {"results", "error"} <= response.keys()
                    and (valid_error if state == "failed" else failure is None)
                    and (isinstance(results, dict) if state == "completed" else results is None)):
                if response["execution_id"] == 0:
                    with self.condition:
                        if run and run.robot_execution and run.robot_execution["state"] in ("ready", "running"):
                            run.robot_execution["state"] = "cancelled"
                    state = None
                self.observe(run, "ok", state)
                return response

        self.observe(run, "unreachable", "unknown")
        raise ProgramError("PROTOCOL_ERROR", "Invalid correlated robot response", path)
