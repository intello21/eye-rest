# Eye Rest

Staring at a screen for hours strains your eyes. Eye Rest runs two independent reminders on the BUSY Bar to help you blink more often and take regular breaks using the well-known **20-20-20 rule**: every 20 minutes, look at something 20 feet (or 6 metres) away for 20 seconds.

## What it does

- **Blink reminders** — a pixel eye briefly closes and reopens on the front display every 25 seconds (configurable). The LED flashes in the accent color at the same time so you notice even without looking at the screen.
- **20-20-20 eye breaks** — every 20 minutes (configurable) the display switches to a full-screen countdown showing "LOOK 20ft" (or "LOOK 6m" in metric mode) and the remaining seconds. The LED turns orange for the duration of the break. When the countdown reaches zero the break ends automatically and the daily break counter increments.
- **Rest screen** — between events the display shows the time remaining until the next break in MM:SS format, a progress bar that fills as the break approaches, and how many breaks you have completed today. The LED stays off.

## Controls

- **OK** — start an eye break immediately
- **Start** — pause or resume all reminders (useful during meetings or lunch)
- **Encoder (turn)** — clockwise postpones the next break by 5 minutes, counter-clockwise brings it 5 minutes closer (minimum 1 minute, maximum 60 minutes)
- **Back** — exit the app

## Settings

- **Break interval** — minutes between eye breaks (5 to 60, default 20)
- **Break length** — duration of each eye break in seconds (10 to 60, default 20)
- **Blink interval** — seconds between blink reminders, set to 0 to disable (0 to 120, default 25)
- **Distance in metres** — when enabled, the break screen shows "LOOK 6m" instead of "LOOK 20ft"
- **Accent color** — color used for the progress bar, timer text, and eye icon

## Building

Requires Node 24 and [busy-cli](https://www.npmjs.com/package/@busy-app/cli).

- *npm install* to install dependencies
- *npm run build* to build the app package
- *npm run typecheck* to type-check the source
