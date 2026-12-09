"""JSON Lines connection contract and the in-process Pico simulator."""

import heapq
import itertools
import json
import time
from dataclasses import dataclass

from .programs import ProgramError, check_depth, validate_robot

ROBOT_STATES = {"ready", "running", "completed", "failed", "cancelled"}
TERMINAL = {"completed", "failed", "cancelled"}


def encode_line(message):
    return json.dumps(message, allow_nan=False, separators=(",", ":")).encode() + b"\n"


def decode_line(line):
    if not line.endswith(b"\n") or b"\n" in line[:-1]:
        raise ValueError("Expected one JSON line")
    value = json.loads(line.decode("utf-8"), parse_constant=reject_constant)
    if not isinstance(value, dict):
        raise ValueError("Expected a JSON object")
    return value


def reject_constant(value):
    raise ValueError(f"{value} is outside JSON")


@dataclass
class Motor:
    speed: int = 0
    direction: str = "stopped"

    def command(self, step):
        op = step["op"]
        if op == "motor.set_speed":
            self.speed = step["speed"]
            if self.speed == 0:
                self.direction = "stopped"
        elif op == "motor.stop" or self.speed == 0:
            self.direction = "stopped"
        else:
            self.direction = op.split(".")[1]


def concurrent(sequences, start, motors):
    """Merge independent step sequences by their next monotonic deadline."""
    pending = []
    order = itertools.count()
    for steps in sequences:
        context = execute_steps(steps, start, motors)
        wake = next(context, None)
        if wake is not None:
            heapq.heappush(pending, (wake, next(order), context))
    now = start
    while pending:
        now, _, context = heapq.heappop(pending)
        yield now
        wake = next(context, None)
        if wake is not None:
            heapq.heappush(pending, (wake, next(order), context))
    return now


def execute_steps(steps, now, motors):
    for step in steps:
        op = step["op"]
        if op == "parallel":
            now = yield from concurrent((branch["steps"] for branch in step["branches"]), now, motors)
        elif op == "wait":
            if step["duration_ms"]:
                now += step["duration_ms"] * 1_000_000
                yield now
        else:
            motors[step["motor"]].command(step)


class SimulatedPico:
    """One paired session. Only the interpreter thread calls exchange."""

    def __init__(self, motor_ids=(0, 1), clock=time.monotonic_ns, *, watchdog_ms=1000):
        self.motors = {motor_id: Motor() for motor_id in motor_ids}
        self.clock = clock
        self.execution_id = 0
        self.run_id = None
        self.safety_latch = None
        self.watchdog_ms = watchdog_ms
        self.last_heartbeat = self.clock()
        self.program = None
        self.state = None
        self.context = None
        self.wake = None

    def exchange(self, line, timeout):
        """Return response line(s) within timeout seconds, or raise TimeoutError."""
        try:
            request = decode_line(line)
        except (ValueError, RecursionError):
            return ()

        request_id = request.get("request_id")
        execution_id = request.get("execution_id")
        if not isinstance(request_id, str) or not request_id or type(execution_id) is not int:
            return ()

        response = {"version": 1, "request_id": request_id, "execution_id": execution_id}
        if isinstance(request.get("run_id"), str):
            response["run_id"] = request["run_id"]
        self.check_watchdog()
        try:
            self.handle(request)
        except ProgramError as exc:
            detail = exc.detail
            response.update(ok=False, error={
                "code": detail["code"], "message": detail["message"], "step_path": detail["step_path"],
            })
        else:
            response.update(ok=True, state="cancelled" if execution_id == 0 else self.state, error=None,
                            results={} if execution_id != 0 and self.state == "completed" else None)
        if execution_id == 0:
            response["safety_latch"] = self.safety_latch
            response["retained_execution_id"] = self.execution_id
            response["retained_state"] = self.state
        return (encode_line(response),)

    def handle(self, request):
        execution_id = request["execution_id"]
        op = request.get("op")
        version = request.get("version")
        if execution_id == 0 and type(version) is int and version == 1:
            if op == "heartbeat":
                self.last_heartbeat = self.clock()
                return
            if op in ("shutdown", "estop", "reset"):
                self.control(op)
                return
        if execution_id <= 0 or type(version) is not int or op not in ("upload", "start", "status", "stop"):
            raise ProgramError("INVALID_REQUEST", "Expected a v1 command and positive execution ID")
        if version != 1:
            raise ProgramError("UNSUPPORTED_VERSION", "Expected protocol version 1")

        if self.safety_latch and op in ("upload", "start"):
            raise ProgramError(self.safety_latch, "Pico safety latch requires reset")
        run_id = request.get("run_id")
        if "run_id" in request and (
            not isinstance(run_id, str) or len(run_id) != 32
            or any(character not in "0123456789abcdef" for character in run_id)
        ):
            raise ProgramError("INVALID_REQUEST", "Expected a lowercase UUID hex run ID")
        self.advance()
        if op == "upload":
            self.upload(execution_id, run_id, request.get("program"))
            return
        if execution_id != self.execution_id:
            raise ProgramError("UNKNOWN_EXECUTION", "Execution ID is not retained")
        if run_id != self.run_id:
            raise ProgramError("SESSION_INVALID", "Execution ID belongs to another run")
        if run_id is not None and op == "start" and self.state == "cancelled":
            raise ProgramError("SESSION_INVALID", "Execution was cancelled")
        if op == "start" and self.state == "ready":
            self.state = "running"
            self.context = concurrent((task["steps"] for task in self.program["tasks"]), self.clock(), self.motors)
            self.wake = next(self.context, None)
            self.advance()
        elif op == "stop":
            if self.state in ("ready", "running"):
                self.state = "cancelled"
                self.context = None
                self.wake = None
            if run_id is not None or self.state == "cancelled":
                self.stop_outputs(clear_speed=run_id is not None)

    def stop_outputs(self, *, clear_speed=True):
        for motor in self.motors.values():
            motor.direction = "stopped"
            if clear_speed:
                motor.speed = 0

    def heartbeat_expired(self):
        return self.watchdog_ms is not None and (
            (self.clock() - self.last_heartbeat) // 1_000_000 >= self.watchdog_ms
        )

    def check_watchdog(self):
        if self.safety_latch or not self.heartbeat_expired():
            return
        self.safety_latch = "COMM_TIMEOUT"
        self.control("shutdown")

    def control(self, op):
        if op == "reset" and self.heartbeat_expired():
            raise ProgramError("RESET_FAILED", "A recent heartbeat is required")
        if op == "estop":
            self.safety_latch = "ESTOP_ACTIVE"
        if self.state in ("ready", "running", None):
            self.state = "cancelled"
        self.context = self.wake = None
        self.stop_outputs()
        if op == "reset":
            self.safety_latch = None

    def advance(self):
        self.check_watchdog()
        if self.state != "running":
            return
        now = self.clock()
        while self.wake is not None and self.wake <= now:
            self.wake = next(self.context, None)
        if self.wake is None:
            self.state = "completed"
            self.context = None

    def upload(self, execution_id, run_id, program):
        if execution_id < self.execution_id:
            raise ProgramError("UNKNOWN_EXECUTION", "Execution ID is older than the retained invocation")
        check_depth(program)
        if execution_id == self.execution_id:
            if run_id != self.run_id:
                raise ProgramError("SESSION_INVALID", "Execution ID belongs to another run")
            if json.dumps(program, sort_keys=True) != json.dumps(self.program, sort_keys=True):
                raise ProgramError("EXECUTION_CONFLICT", "Execution ID already has a different program")
            return
        if self.state == "running":
            raise ProgramError("BUSY", "An invocation is already running")
        validate_robot(program, self.motors)
        self.execution_id = execution_id
        self.run_id = run_id
        self.program = program
        self.state = "ready"
