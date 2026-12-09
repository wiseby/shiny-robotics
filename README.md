# shiny-robotics

Shiny Robotics is an educational robotics platform for children to assemble simple robots and program them visually with Blockly. Each robot pairs a dedicated Raspberry Pi Zero with a Raspberry Pi Pico running MicroPython.

## Project goals

- Affordable, modular and accessible educational robots.
- Simple hardware that children can assemble and understand.
- A visual programming environment built with Blockly.
- A small, readable MicroPython firmware running on each robot.
- An architecture that separates programs, execution, communication and hardware.

## Architecture v1

| Module | Responsibility |
| --- | --- |
| **Blockly interface** | Edits and saves the workspace, generates Hub Program JSON v1, and provides Run, Status, and Stop controls through the Execution panel. |
| **Zero service** | Serves Blockly and exposes a FastAPI HTTP/JSON API. A dedicated interpreter thread runs one program at a time, evaluates hub logic, and manages the connection to the paired Pico. |
| **Pico firmware** | Validates and executes Robot Program JSON v1, schedules local tasks and parallel branches, and controls motors through hardware drivers. |

The browser submits the complete hub program to the Zero and polls it for run status. A run continues if the browser disconnects. The Zero executes hub steps sequentially, including variables, conditions, loops, and waits. At each inline robot container, it resolves inputs, uploads a concrete robot program, starts it separately, and waits for the outcome before advancing.

## Full-chain development

Start Blockly and FastAPI with either the Pico simulator or a physical Pico connected through a selectable serial device. [Development launcher and API examples](zero/README.md).

## Development status

The first integration milestone uses a Pico simulator. The simulator is a development component that implements the Pico's JSON Lines interface. It lets us exercise upload, start, status, and cancellation without connecting motors.

The [Blockly Hub editor](hub/README.md), Zero service, simulator, and Pico firmware are in this repository. The editor supports workspace presets, resizable panels, Focus Mode, and a foldable JSON preview.

Physical deployment work includes nRF24L01+ radio framing, sensor and named result support, motor behavior at container boundaries, and a Pico-local watchdog. The firmware development workflow uses MicroPython and `mpremote` over USB serial.

## Specifications

- [System architecture](docs/architecture.md)
- [Hub Program JSON v1](docs/hub-program-format-v1.md)
- [Robot Program JSON v1](docs/program-format-v1.md)
- [Communication protocol v1](docs/communication-protocol-v1.md)

## Contributing and development principles

This project favours:

- Readable, modular and maintainable code.
- Lightweight dependencies.
- Small, testable components.
- Clear separation between program representation, execution, communication and hardware.
- Explicitly documented design decisions.
- Educational simplicity over unnecessary abstraction.

## License

This project is licensed under the Apache License 2.0. See [LICENSE](LICENSE).
