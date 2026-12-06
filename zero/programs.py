"""Validation and evaluation for the v1 hub and robot program formats."""

import math
import operator
import re
from copy import deepcopy

MAX_DEPTH = 64
MAX_INTEGER_BITS = 8192
NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
ARITHMETIC = {
    "add": operator.add, "sub": operator.sub, "mul": operator.mul,
    "div": operator.truediv, "mod": operator.mod,
}
ORDERING = {"lt": operator.lt, "lte": operator.le, "gt": operator.gt, "gte": operator.ge}
BINARY = ARITHMETIC.keys() | ORDERING.keys() | {"eq", "ne", "and", "or"}
ROBOT_PARAMETERS = {
    "wait": ("duration_ms",),
    "motor.set_speed": ("motor", "speed"),
    "motor.forward": ("motor",),
    "motor.backward": ("motor",),
    "motor.stop": ("motor",),
}


class ProgramError(Exception):
    def __init__(self, code, message, path=None, robot_path=None):
        super().__init__(message)
        self.detail = {
            "code": code, "message": message,
            "step_path": path, "robot_step_path": robot_path,
        }


def invalid(path, message):
    raise ProgramError("INVALID_PROGRAM", message, path)


def pointer(path, key):
    escaped = str(key).replace("~", "~0").replace("/", "~1")
    return f"{path}/{escaped}"


def scalar(value):
    return type(value) in (str, bool, int) or type(value) is float and math.isfinite(value)


def identifier(value):
    return isinstance(value, str) and bool(value.strip())


def variable_name(value):
    return isinstance(value, str) and NAME.fullmatch(value) is not None


def check_depth(value, path="", depth=0):
    if depth > MAX_DEPTH:
        invalid(path, f"Maximum JSON nesting depth is {MAX_DEPTH}")
    if type(value) is float and not math.isfinite(value):
        invalid(path, "Expected a finite number")
    if type(value) is int and value.bit_length() > MAX_INTEGER_BITS:
        invalid(path, "Integer is out of range")
    if isinstance(value, dict):
        for key, child in value.items():
            check_depth(child, pointer(path, key), depth + 1)
    elif isinstance(value, list):
        for index, child in enumerate(value):
            check_depth(child, pointer(path, index), depth + 1)


def expression(value, path):
    if scalar(value):
        return
    if isinstance(value, dict):
        if value.keys() == {"var"} and variable_name(value["var"]):
            return
        op = value.get("operator")
        if op == "not" and value.keys() == {"operator", "operand"}:
            expression(value["operand"], pointer(path, "operand"))
            return
        if isinstance(op, str) and op in BINARY and value.keys() == {"operator", "left", "right"}:
            for field in ("left", "right"):
                expression(value[field], pointer(path, field))
            return
    invalid(path, "Expected a scalar, variable reference, or supported operator expression")


def evaluate(value, variables, path):
    if not isinstance(value, dict):
        return value
    if "var" in value:
        name = value["var"]
        if name not in variables:
            raise ProgramError("UNDEFINED_VARIABLE", f"Variable {name!r} is undefined", path)
        return variables[name]

    op = value["operator"]
    if op == "not":
        operand_path = pointer(path, "operand")
        return not boolean(evaluate(value["operand"], variables, operand_path), operand_path)

    left_path = pointer(path, "left")
    right_path = pointer(path, "right")
    left = evaluate(value["left"], variables, left_path)
    if op in ("and", "or"):
        boolean(left, left_path)
        if left == (op == "or"):
            return left
        return boolean(evaluate(value["right"], variables, right_path), right_path)

    right = evaluate(value["right"], variables, right_path)
    numeric = type(left) in (int, float) and type(right) in (int, float)
    if op in ("eq", "ne"):
        if not numeric and type(left) is not type(right):
            raise ProgramError("TYPE_ERROR", "Expected comparable operands", path)
        return (left == right) if op == "eq" else (left != right)
    if not numeric:
        raise ProgramError("TYPE_ERROR", "Expected numeric operands", path)
    if op in ORDERING:
        return ORDERING[op](left, right)
    try:
        result = ARITHMETIC[op](left, right)
    except ZeroDivisionError as exc:
        raise ProgramError("DIVISION_BY_ZERO", "Division or remainder by zero", path) from exc
    except OverflowError as exc:
        raise ProgramError("INVALID_VALUE", "Numeric result is out of range", path) from exc
    if not scalar(result) or type(result) is int and result.bit_length() > MAX_INTEGER_BITS:
        raise ProgramError("INVALID_VALUE", "Numeric result is out of range", path)
    return result


def boolean(value, path, *, code="TYPE_ERROR"):
    if type(value) is not bool:
        raise ProgramError(code, "Expected a boolean", path)
    return value


def nonnegative_integer(value, path, *, code=None):
    if type(value) is not int:
        raise ProgramError(code or "TYPE_ERROR", "Expected an integer", path)
    if value < 0:
        raise ProgramError(code or "INVALID_VALUE", "Expected a non-negative integer", path)
    return value


def object_at(value, path):
    if not isinstance(value, dict):
        invalid(path, "Expected an object")


def array_at(value, path, minimum=0):
    if not isinstance(value, list):
        invalid(path, "Expected an array")
    if len(value) < minimum:
        invalid(path, f"Expected at least {minimum} entries")
    return ((item, pointer(path, index)) for index, item in enumerate(value))


def program_header(program, path, format_id):
    object_at(program, path)
    if program.get("format") != format_id:
        invalid(pointer(path, "format"), f"Expected the {format_id} format")
    if type(program.get("version")) is not int or program["version"] != 1:
        invalid(pointer(path, "version"), "Expected integer version 1")
    if not identifier(program.get("program_id")):
        invalid(pointer(path, "program_id"), "Expected a non-empty program ID")


def robot_parameter(value, key, path, motor_ids, *, code=None):
    nonnegative_integer(value, path, code=code)
    if key == "speed" and value > 100:
        raise ProgramError(code or "INVALID_VALUE", "Expected a motor speed from 0 to 100", path)
    if key == "motor" and value not in motor_ids:
        raise ProgramError(code or "INVALID_VALUE", f"Motor {value} is unavailable", path)


def robot_steps(steps, path, in_branch=False):
    for step, step_path in array_at(steps, path):
        object_at(step, step_path)
        op = step.get("op")
        if op == "parallel" and not in_branch:
            for branch, branch_path in array_at(step.get("branches"), pointer(step_path, "branches"), 2):
                object_at(branch, branch_path)
                yield from robot_steps(branch.get("steps"), pointer(branch_path, "steps"), True)
        elif isinstance(op, str) and op in ROBOT_PARAMETERS:
            for key in ROBOT_PARAMETERS[op]:
                yield step, key, pointer(step_path, key)
        else:
            invalid(pointer(step_path, "op"), "Unsupported robot operation at this position")


def robot_fields(program, path):
    program_header(program, path, "shiny-robotics")
    ids = set()
    for task, task_path in array_at(program.get("tasks"), pointer(path, "tasks"), 1):
        object_at(task, task_path)
        task_id = task.get("id")
        if not identifier(task_id) or task_id in ids:
            invalid(pointer(task_path, "id"), "Expected a unique, non-empty task ID")
        ids.add(task_id)
        yield from robot_steps(task.get("steps"), pointer(task_path, "steps"))


def validate_robot(program, motor_ids, *, path="", template=False):
    for step, key, field_path in robot_fields(program, path):
        value = step.get(key)
        if template and isinstance(value, dict):
            expression(value, field_path)
        else:
            robot_parameter(value, key, field_path, motor_ids, code="INVALID_PROGRAM")


def resolve_robot(template, variables, path, motor_ids):
    program = deepcopy(template)
    for step, key, robot_path in robot_fields(program, ""):
        hub_path = f"{path}/program{robot_path}"
        try:
            value = evaluate(step[key], variables, hub_path)
            robot_parameter(value, key, hub_path, motor_ids)
        except ProgramError as exc:
            exc.detail["robot_step_path"] = robot_path
            raise
        step[key] = value
    return program


def validate_hub(program, motor_ids):
    check_depth(program)
    program_header(program, "", "shiny-robotics-hub")
    validate_hub_steps(program.get("steps"), "/steps", motor_ids)


def validate_hub_steps(steps, path, motor_ids):
    for step, step_path in array_at(steps, path):
        object_at(step, step_path)
        op = step.get("op")
        if op == "execute_on_robot":
            validate_robot(step.get("program"), motor_ids, path=f"{step_path}/program", template=True)
            outputs = step.get("outputs", {})
            object_at(outputs, f"{step_path}/outputs")
            names = set()
            for result, name in outputs.items():
                if not variable_name(name) or name in names:
                    invalid(pointer(f"{step_path}/outputs", result), "Expected a unique destination variable")
                names.add(name)
        elif op == "set_variable":
            if not variable_name(step.get("name")):
                invalid(f"{step_path}/name", "Expected a variable name")
            expression(step.get("value"), f"{step_path}/value")
        elif op in ("wait", "repeat", "if", "while"):
            field = {"wait": "duration_ms", "repeat": "count", "if": "condition", "while": "condition"}[op]
            value, field_path = step.get(field), pointer(step_path, field)
            expression(value, field_path)
            if not isinstance(value, dict):
                if op in ("wait", "repeat"):
                    nonnegative_integer(value, field_path, code="INVALID_PROGRAM")
                else:
                    boolean(value, field_path, code="INVALID_PROGRAM")
            if op in ("repeat", "while"):
                validate_hub_steps(step.get("steps"), f"{step_path}/steps", motor_ids)
            elif op == "if":
                validate_hub_steps(step.get("then"), f"{step_path}/then", motor_ids)
                validate_hub_steps(step.get("else", []), f"{step_path}/else", motor_ids)
        else:
            invalid(f"{step_path}/op", "Unsupported hub operation")
