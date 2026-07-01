# DeltaMeshFlasher

A tiny cross-platform desktop app that puts Meshtastic® radios into DFU mode over serial.

**No Python. No Meshtastic CLI. No drivers to hunt down.** The serial protocol is
implemented natively inside the app — just download, run, click.

## Download

Grab the latest installer for your OS from the
[**Releases**](https://github.com/DeltaPlusProtoTyping/DeltaMeshFlasher/releases) page:

| OS      | File                        |
| ------- | --------------------------- |
| Windows | `DeltaMeshFlasher-Setup-*.exe` |
| macOS   | `DeltaMeshFlasher-*.dmg`    |
| Linux   | `DeltaMeshFlasher-*.AppImage` |

## Usage

1. Plug in your radio over USB
2. Launch DeltaMeshFlasher — your serial ports are listed
3. Click **Enter DFU** next to the radio's port
4. Watch the log: the app verifies it's a Meshtastic device, sends the DFU
   command, and the radio reboots into its bootloader

On nRF52 boards (RAK4631, T-Echo, Seeed T1000-E, …) the radio re-enumerates as a
UF2 mass-storage drive — drag a `.uf2` firmware file onto it to flash. To leave
DFU mode without flashing, press the reset button once.

> **Note:** `enter_dfu_mode_request` is implemented on nRF52 (and RP2040)
> targets. ESP32 boards use a different flashing flow and won't respond to it.

## How it works

DeltaMeshFlasher speaks just enough of the Meshtastic client protocol to do one job:

1. Opens the selected serial port at 115200 baud
2. Sends `ToRadio{want_config_id}` and reads `FromRadio{my_info}` to learn the
   local node number — this doubles as verification that the device really is a
   Meshtastic radio
3. Sends `AdminMessage{enter_dfu_mode_request: true}` addressed to the local node
4. Watches the port drop as the radio reboots into its bootloader

Protobuf field numbers are verified against the official
[meshtastic/protobufs](https://github.com/meshtastic/protobufs) definitions.

## Development

```sh
npm install
npm start          # compile TypeScript and launch the app
npm run dist       # build an installer for the current OS
```

Built with Electron + TypeScript + [serialport](https://serialport.io/).

## Releasing

Installers for Windows (NSIS), macOS (DMG), and Linux (AppImage) are built by
GitHub Actions on every `v*` tag and published to GitHub Releases:

```sh
npm version patch
git push --follow-tags
```

## License

MIT. Meshtastic® is a registered trademark of Meshtastic LLC. DeltaMeshFlasher
is an unofficial community tool and is not affiliated with or endorsed by
Meshtastic LLC.
