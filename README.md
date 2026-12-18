# Ridge ski tracker

Open RidgeLogger/RidgeLogger.ino with Record.h in the same folder. Upload the sketch to the Nano. Publish only web/ to Render. Your routes travel directly from the Nano to your browser.

## Arduino setup

1. In Arduino IDE select Arduino Nano ESP32 from Arduino ESP32 Boards. Tested compilation used core 2.0.18-arduino.5. Use Pin Numbering → By GPIO number (legacy), Partition Scheme → With FAT partition (default), USB Mode → Normal mode (TinyUSB). Keep the same partition scheme after logging. Avoid full flash erases.
2. Install TinyGPSPlus, Adafruit SSD1306, Adafruit GFX Library and Adafruit BusIO from Library Manager. FFat and Wire come with the board.
3. Connect OLED and MPU SDA to A4 (GPIO 11), both SCL to A5 (GPIO 12). Use common ground and 3.3 V logic. Check supply ratings. GPS TX goes to D0 (GPIO 44). GPS RX can connect to D1 (GPIO 43) or remain disconnected. Optional normally-open erase button goes between D2 (GPIO 5) and GND. No external pull-up needed.
4. Mount the MPU rigidly with +X forward, +Z up. Use an SSD1306 128×64 at 0x3C or 0x3D. MPU IDs 0x70, 0x71 and 0x73 are supported. The sketch starts tilt immediately and estimates gyro bias in the background. It runs with GPS alone if the MPU is missing.
5. Upload. Test outdoors with a clear sky. GPS must output standard RMC and GGA sentences at 9600 baud or adjust GPS_BAUD. For 2 distinct fixes per second, configure the receiver itself for 2 Hz with sufficient serial bandwidth. Default 1 Hz receivers repeat coordinates. UTC comes from GPS at startup and then advances with the Nano clock. Check your first test run before relying on it.

## OLED and logging

BEST is the top mph across saved runs. LAST is the last completed run's top mph. NOW is estimated horizontal speed. The percentage is flash usage. GPS SILENT means check wiring and power. GPS SEARCH needs fresh position, altitude, time/date and speed, at least four satellites and acceptable HDOP. READY means waiting for a descent. CHECKING buffers up to 30 seconds in RAM. RECORDING writes the run to flash.

The detector needs at least five seconds at 5 mph or more with a 4 m drop from the start of the buffer to smoothed altitude. It includes the buffered start. A run ends after 12 seconds below 3 mph, five seconds more than 9 m above the smoothed low point, or over five seconds without usable fixes. The stop interval can appear at the end of the track. Lifts should usually be excluded. Flat or short runs may be missed. Noisy altitude or a downhill drive can cause false runs. Tune Detector in Record.h. Power off before driving home.

Two samples per second are scheduled during runs with usable fixes. Flash and USB activity can introduce timing jitter. A 24-byte record uses about 169 KiB per hour. Allow roughly 50 hours on a nearly empty default FAT partition. No automatic overwrite. The sketch flushes every ten records and on run completion. Wait for READY before turning off power. Sudden power loss can lose recent samples or damage FAT. LOG STOPPED means export before troubleshooting storage.

On first use an entirely blank FAT partition is initialized automatically. CHECK FAT means the tracker cannot save. Check the board partition settings first. If the partition contains data, recover it before any reformat. Only if you intend to destroy everything on that FAT partition, while CHECK FAT is displayed, send INITIALIZE EMPTY RIDGE FAT from Serial Monitor at 115200 with Newline selected. This manual recovery command formats the whole FAT partition. Normal erase buttons remove only the ski log.

## Render hosting

1. The repository root contains render.yaml and web/ side by side. Remove any old Ridge/Ridge prefix from your Render settings. Keep personal JSON logs out of the repository.
2. In Render create a Static Site and connect that repo. Leave the root directory blank. Set Build Command to `echo ready` and Publish Directory to `web`. Alternatively create a Blueprint from render.yaml. There are no environment variables, API keys or server processes.
3. Open the direct HTTPS address in desktop Chrome or Edge. For local testing, run `python -m http.server 8000 --directory web` from Ridge/ and visit http://localhost:8000. Avoid embedded previews for USB access.
4. With no saved USB import, demo runs follow mapped Pomerelle trails. Winter 3D shows simulated snow over real satellite imagery. Right-drag to rotate and tilt, scroll to zoom, or use Orbit and the tilt slider. Satellite restores the original imagery. Choose 2D for OpenStreetMap or if the 3D tiles fail. WebGL 2 is required for 3D. Internet access is required for map tiles. See [trail data and credits](TRAILS.md). MapLibre GL JS and Leaflet are bundled with their licenses. Respect OpenStreetMap's tile usage policy for personal interactive use. Choose a dedicated tile provider before scaling.

## Import after skiing

1. Finish the run, plug in a USB data cable and close Arduino Serial Monitor and Plotter. Wait until the OLED is out of RECORDING. Click Import via USB and select the Nano's serial port. Browser permission requires a click. If the board resets, wait for startup and retry. Keep the tab open during export.
2. USB transfers are checked against a sample count and checksum. Each USB or JSON import adds to this site's history in the current browser. Repeated samples with the same timestamp and run number are counted once. Import JSON restores older backups. Back up all saves the complete history even when a date is selected. Keep backups before erasing the tracker or clearing browser data. Forget history removes all days in this browser. Refresh or close the tab to release the port before uploading firmware.
3. Hover a route for its maximum speed. Select a route or list entry to zoom. Hover the speed plot to locate that sample. Fit all runs restores the overview. The list uses your computer's time zone. Distance sums GPS positions, omitting large gaps. Vertical drop compares first and last altitude.
4. Red dots mark possible impacts at 3.5 g or above with a four-second cooldown. Tap one for time, location and peak acceleration. Hard landings, bumps and equipment handling can trigger dots. Crashes can be missed. This is not an emergency alert system. The ±0.5 mph limit only bounds the inertial adjustment. GPS can have larger errors.
5. After backup, use Erase tracker and confirm, or hold the optional D2 button for six seconds while idle. The physical button erases without requiring a computer or backup. Both controls clear all runs and speed records. Neither removes downloaded files.

The site does not upload route logs to Render. Tile requests disclose the viewed map area and your IP to the map provider. JSON files contain precise coordinates and timestamps. Keep them private.

## Ski days

Choose a ski day by weekday and date or select Past 7 days, Past 30 days or All time. Ranges include today and use the computer's local time zone. A run belongs to its start date even if it crosses midnight. Fit all runs fits the current filter. All time covers all imports retained on this site in this browser. For a different device or Render URL, transfer history using Back up all and Import JSON. Browser storage may be cleared. This app assumes one tracker.

Run the date checks with `TZ=America/Denver node tests/dates.cjs`.

## Run visibility

Open the three dots beside a run. Highlight keeps the run in the list and on the map across date filters. A star marks it. Only runs in the chosen period count toward the summary. Remove highlight returns a run to normal date filtering. Hide run removes it from the list, map and totals. Hidden lists all hidden runs across dates and lets you restore them.

These preferences stay in the current browser. Back up all includes every recorded run, including hidden runs, without the display preferences. Forget history clears the preferences too.

## Protocol and checks

The browser sends RIDGE GET followed by a newline. Firmware replies with newline-delimited JSON, starting with begin (count) and version 1. Each point has run, t (UTC ms), lat, lon, mph, m (GPS altitude in meters), g (peak acceleration magnitude during the sample in g, 0 if unavailable) and hit (0 or 1). The trailer has end (count) and hash (unsigned FNV-1a over point lines without line endings). USB transfer temporarily suspends sampling. The saved browser file wraps the points in a JSON object.

Run the detector test using `g++ -std=c++11 tests/runs.cpp -o runs && ./runs`. The sketch compiled for Nano ESP32 and the browser was checked with a simulated serial device. Physical hardware and on-snow behavior still need testing.
