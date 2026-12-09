"""Cooperative task queue and the v1 invocation lifecycle."""

from collections import deque

from robot_program import ProtocolError, check_json, same_json, validate_program

# Keep each deadline inside the MicroPython ticks_diff half-period.
WAIT_SLICE_MS = 60_000


class Context:
    def __init__(self, steps, path, task_id, parent=None):
        self.steps = steps
        self.path = path
        self.task_id = task_id
        self.parent = parent
        self.index = 0
        self.children = 0
        self.deadline = None
        self.remaining = 0

    def wait(self, duration, now, clock):
        interval = min(duration, WAIT_SLICE_MS)
        self.deadline = clock.ticks_add(now, interval)
        self.remaining = duration - interval


class Pico:
    def __init__(self, motors, clock, *, watchdog_ms=None):
        self.motors = motors
        self.clock = clock
        self.execution_id = 0
        self.run_id = None
        self.safety_latch = None
        self.watchdog_ms = watchdog_ms
        self.last_heartbeat = self.clock.ticks_ms()
        self.program = None
        self.state = None
        self.error = None
        self.queue = None

    def stop_outputs(self, *, clear_speed=False, confirm=False):
        failed = False
        for motor in self.motors.values():
            try:
                if clear_speed:
                    motor.speed = 0
                motor.command({"op": "motor.stop"})
            except Exception:
                # A driver failure must not prevent stopping the other motors.
                failed = True
        if failed and confirm:
            raise ProtocolError("SHUTDOWN_FAILED", "Could not stop every motor output")

    def upload(self, execution_id, run_id, program):
        if execution_id < self.execution_id:
            raise ProtocolError("UNKNOWN_EXECUTION", "Execution ID is older than the retained invocation")
        if execution_id == self.execution_id:
            if run_id != self.run_id:
                raise ProtocolError("SESSION_INVALID", "Execution ID belongs to another run")
            check_json(program)
            if not same_json(program, self.program):
                raise ProtocolError("EXECUTION_CONFLICT", "Execution ID already has a different program")
            return
        if self.state == "running":
            raise ProtocolError("BUSY", "An invocation is already running")
        check_json(program)
        capacity = validate_program(program, self.motors)
        self.capacity = capacity
        self.execution_id = execution_id
        self.run_id = run_id
        self.program = program
        self.state = "ready"
        self.error = None

    def handle(self, request):
        execution_id = request["execution_id"]
        op = request.get("op")
        version = request.get("version")
        if execution_id == 0 and type(version) is int and version == 1:
            if op == "heartbeat":
                self.last_heartbeat = self.clock.ticks_ms()
                return
            if op in ("shutdown", "estop", "reset"):
                self.control(op)
                return
        if execution_id <= 0 or type(version) is not int or op not in ("upload", "start", "status", "stop"):
            raise ProtocolError("INVALID_REQUEST", "Expected a v1 command and positive execution ID")
        if version != 1:
            raise ProtocolError("UNSUPPORTED_VERSION", "Expected protocol version 1")
        if self.safety_latch and op in ("upload", "start"):
            raise ProtocolError(self.safety_latch, "Pico safety latch requires reset")
        run_id = request.get("run_id")
        if "run_id" in request and (
            not isinstance(run_id, str) or len(run_id) != 32
            or any(character not in "0123456789abcdef" for character in run_id)
        ):
            raise ProtocolError("INVALID_REQUEST", "Expected a lowercase UUID hex run ID")
        if op == "upload":
            self.upload(execution_id, run_id, request.get("program"))
            return
        if execution_id != self.execution_id:
            raise ProtocolError("UNKNOWN_EXECUTION", "Execution ID is not retained")
        if run_id != self.run_id:
            raise ProtocolError("SESSION_INVALID", "Execution ID belongs to another run")
        if run_id is not None and op == "start" and self.state == "cancelled":
            raise ProtocolError("SESSION_INVALID", "Execution was cancelled")
        if op == "start" and self.state == "ready":
            queue = deque((), self.capacity)
            for index, task in enumerate(self.program["tasks"]):
                queue.append(Context(task["steps"], f"/tasks/{index}/steps", task["id"]))
            self.queue = queue
            self.state = "running"
        elif op == "stop":
            if self.state in ("ready", "running"):
                self.queue = None
                self.state = "cancelled"
            if run_id is not None or self.state == "cancelled":
                self.stop_outputs(clear_speed=run_id is not None, confirm=True)

    def advance_context(self, context):
        if context.deadline is not None:
            now = self.clock.ticks_ms()
            overdue = self.clock.ticks_diff(now, context.deadline)
            if overdue < 0:
                self.queue.append(context)
                return
            if context.remaining > overdue:
                context.wait(context.remaining - overdue, now, self.clock)
                self.queue.append(context)
                return
            context.deadline = None

        if context.index == len(context.steps):
            parent = context.parent
            if parent is not None:
                parent.children -= 1
                if parent.children == 0:
                    self.queue.append(parent)
            return

        index = context.index
        step = context.steps[index]
        context.index += 1
        op = step["op"]
        if op == "parallel":
            branches = step["branches"]
            context.children = len(branches)
            for branch_index, branch in enumerate(branches):
                path = f"{context.path}/{index}/branches/{branch_index}/steps"
                self.queue.append(Context(branch["steps"], path, context.task_id, context))
            return
        if op == "wait":
            if step["duration_ms"]:
                context.wait(step["duration_ms"], self.clock.ticks_ms(), self.clock)
        else:
            self.motors[step["motor"]].command(step)
        self.queue.append(context)

    def heartbeat_expired(self):
        return self.watchdog_ms is not None and (
            self.clock.ticks_diff(self.clock.ticks_ms(), self.last_heartbeat) >= self.watchdog_ms
        )

    def check_watchdog(self):
        if self.safety_latch or not self.heartbeat_expired():
            return
        self.safety_latch = "COMM_TIMEOUT"
        try:
            self.control("shutdown")
        except ProtocolError:
            pass  # The latch still inhibits commands. A reset must retry shutdown.

    def control(self, op):
        if op == "reset" and self.heartbeat_expired():
            raise ProtocolError("RESET_FAILED", "A recent heartbeat is required")
        if op == "estop":
            self.safety_latch = "ESTOP_ACTIVE"
        if self.state in ("ready", "running", None):
            self.state = "cancelled"
        self.queue = None
        self.stop_outputs(clear_speed=True, confirm=True)
        if op == "reset":
            self.safety_latch = None

    def advance(self):
        self.check_watchdog()
        if self.state != "running":
            return
        context = self.queue.popleft()
        index = context.index
        try:
            self.advance_context(context)
        except Exception as exc:
            self.state = "failed"
            self.queue = None
            self.stop_outputs()
            self.error = {
                "code": "ROBOT_RUNTIME_ERROR",
                "message": f"Program {self.program['program_id']}, task {context.task_id}: {exc}",
                "step_path": f"{context.path}/{index}",
            }
            return
        if len(self.queue) == 0:
            self.state = "completed"
            self.queue = None
