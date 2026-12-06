#!/usr/bin/env bash
set -euo pipefail

usage() {
    echo "Usage: bash zero/dev.sh [--serial DEVICE | --simulator]"
    echo "Uses SHINY_ROBOTICS_SERIAL_DEVICE if no option is given."
    echo "Set SHINY_ROBOTICS_BLOCKLY_DIST to serve a separate Blockly Hub v1 build."
}

case "${1:-}" in
    "")
        [[ $# == 0 ]] || { usage >&2; exit 2; }
        ;;
    --serial)
        [[ $# == 2 && -n "$2" && "$2" != --* ]] || { usage >&2; exit 2; }
        export SHINY_ROBOTICS_SERIAL_DEVICE="$2"
        ;;
    --simulator)
        [[ $# == 1 ]] || { usage >&2; exit 2; }
        unset SHINY_ROBOTICS_SERIAL_DEVICE
        ;;
    -h|--help)
        usage
        exit 0
        ;;
    *)
        usage >&2
        exit 2
        ;;
esac

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
if [[ ! -x zero/.venv/bin/python ]]; then
    echo "Set up zero/.venv and install zero/requirements.txt. See zero/README.md." >&2
    exit 1
fi

if [[ -z "${SHINY_ROBOTICS_BLOCKLY_DIST:-}" && -f hub/package.json ]]; then
    (cd hub && ./node_modules/.bin/webpack --mode development)
    SHINY_ROBOTICS_BLOCKLY_DIST="$PWD/hub/build"
fi
export SHINY_ROBOTICS_BLOCKLY_DIST="${SHINY_ROBOTICS_BLOCKLY_DIST:-$PWD/hub/dist}"
if [[ ! -f "$SHINY_ROBOTICS_BLOCKLY_DIST/index.html" ]]; then
    echo "Blockly Hub v1 build missing. Build the hub and set SHINY_ROBOTICS_BLOCKLY_DIST. See zero/README.md." >&2
    exit 1
fi

echo "Blockly build: $SHINY_ROBOTICS_BLOCKLY_DIST"
if [[ -n "${SHINY_ROBOTICS_SERIAL_DEVICE:-}" ]]; then
    echo "Pico connection: $SHINY_ROBOTICS_SERIAL_DEVICE (115200 baud, 8N1)"
else
    echo "Pico connection: simulator"
fi
exec zero/.venv/bin/python -m uvicorn zero.app:app --workers 1 --log-level debug
