"""Validation for concrete Robot Program JSON v1."""

MOTOR_OPS = ("motor.set_speed", "motor.forward", "motor.backward", "motor.stop")


class ProtocolError(Exception):
    def __init__(self, code, message, path=None):
        self.detail = {"code": code, "message": message, "step_path": path}


def require(condition, path, message):
    if not condition:
        raise ProtocolError("INVALID_PROGRAM", message, path)


def identifier(value):
    return isinstance(value, str) and bool(value.strip())


def check_json(value, path="", depth=0):
    require(depth <= 64, path, "Maximum program nesting depth is 64")
    if type(value) is float:
        require(value == value and abs(value) != float("inf"), path, "Expected a finite number")
    elif isinstance(value, dict):
        for key in value:
            escaped = key.replace("~", "~0").replace("/", "~1")
            check_json(value[key], f"{path}/{escaped}", depth + 1)
    elif isinstance(value, list):
        for index, child in enumerate(value):
            check_json(child, f"{path}/{index}", depth + 1)


def same_json(left, right):
    if type(left) is not type(right):
        return False
    if isinstance(left, dict):
        return len(left) == len(right) and all(
            key in right and same_json(left[key], right[key]) for key in left
        )
    if isinstance(left, list):
        return len(left) == len(right) and all(
            same_json(a, b) for a, b in zip(left, right)
        )
    return left == right


def nonnegative(value):
    return type(value) is int and value >= 0


def validate_steps(steps, path, motors, in_branch=False):
    require(isinstance(steps, list), path, "Expected a steps array")
    branches_total = 0
    for index, step in enumerate(steps):
        location = f"{path}/{index}"
        require(isinstance(step, dict), location, "Expected an operation object")
        op = step.get("op")
        if op == "parallel" and not in_branch:
            branches = step.get("branches")
            require(isinstance(branches, list) and len(branches) >= 2,
                    location + "/branches", "Expected at least two branches")
            for branch_index, branch in enumerate(branches):
                branch_path = f"{location}/branches/{branch_index}"
                require(isinstance(branch, dict), branch_path, "Expected a branch object")
                validate_steps(branch.get("steps"), branch_path + "/steps", motors, True)
            branches_total += len(branches)
        elif op == "wait":
            require(nonnegative(step.get("duration_ms")), location + "/duration_ms",
                    "Expected a non-negative integer duration")
        elif op in MOTOR_OPS:
            motor = step.get("motor")
            require(nonnegative(motor) and motor in motors, location + "/motor",
                    "Expected an available logical motor ID")
            if op == "motor.set_speed":
                speed = step.get("speed")
                require(nonnegative(speed) and speed <= 100, location + "/speed",
                        "Expected an integer speed from 0 to 100")
        else:
            require(False, location + "/op", "Unsupported robot operation at this position")
    return branches_total


def validate_program(program, motors):
    """Return an upper bound on the number of scheduled contexts."""
    require(isinstance(program, dict), "", "Expected a robot program object")
    require(program.get("format") == "shiny-robotics", "/format", "Expected shiny-robotics")
    version = program.get("version")
    require(type(version) is int and version == 1, "/version", "Expected integer version 1")
    require(identifier(program.get("program_id")), "/program_id", "Expected a non-empty program ID")
    tasks = program.get("tasks")
    require(isinstance(tasks, list) and tasks, "/tasks", "Expected at least one task")
    ids = set()
    capacity = len(tasks)
    for index, task in enumerate(tasks):
        path = f"/tasks/{index}"
        require(isinstance(task, dict), path, "Expected a task object")
        task_id = task.get("id")
        require(identifier(task_id) and task_id not in ids, path + "/id",
                "Expected a unique, non-empty task ID")
        ids.add(task_id)
        capacity += validate_steps(task.get("steps"), path + "/steps", motors)
    return capacity
