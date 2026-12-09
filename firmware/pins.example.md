# Pico test pinout / Stiftkarta för Pico-testet

The table applies to [pins.example.json](pins.example.json) on the original Raspberry Pi Pico. The JSON uses GPIO numbers. Use the physical pin column to locate the pins on the header.

Tabellen gäller [pins.example.json](pins.example.json) på den ursprungliga Raspberry Pi Pico. JSON-filen använder GPIO-nummer. Kolumnen för fysiska stift visar var stiften sitter på kontaktraden.

| Signal / Funktion | GPIO | Physical pin / Fysiskt stift |
| --- | --- | ---: |
| Motor 0 forward / Motor 0 framåt | GP13 | **17** |
| Motor 0 reverse / Motor 0 bakåt | GP15 | 20 |
| Motor 1 forward / Motor 1 framåt | GP4 | 6 |
| Motor 1 reverse / Motor 1 bakåt | GP5 | 7 |
| UART0 transmit / UART0 sändning (TX) | GP0 | 1 |
| UART0 receive / UART0 mottagning (RX) | GP1 | 2 |

With power off, move the motor 0 forward control wire from physical pin 19 (GP14) to physical pin 17 (GP13). The adjacent physical pin 18 is ground (GND).

Bryt strömmen och flytta styrledningen för motor 0 framåt från fysiskt stift 19 (GP14) till fysiskt stift 17 (GP13). Det intilliggande fysiska stiftet 18 är jord (GND).

[Official Raspberry Pi Pico pinout / Officiell stiftkarta för Raspberry Pi Pico](https://pip-assets.raspberrypi.com/categories/610-raspberry-pi-pico/documents/RP-008309-DS-1-Pico-R3-A4-Pinout.pdf)
