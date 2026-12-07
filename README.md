# Raw Material Tracker

A local web app for tracking raw material prices and how they move the cost of
Key components and Feature Values. Data is stored in a SQLite file next to the
program, so nothing leaves your PC or your synced folder.

## Quick start

1. Install [Node.js](https://nodejs.org) 22.13 or newer (24 recommended).
2. Double-click `start.bat`.
   - The first run installs packages and builds the page, which takes a minute.
   - Your browser opens at <http://localhost:5177>.
3. When you are done, click **Log out** in the top right corner, or just close
   the browser tab. The program stops by itself.

To start without the batch file:

```
npm install
npm run build
npm start
```

## What it does

### Raw material

- Each material has a date range and a list of incidents (suppliers or price
  sources). The **HP** incident is always there and holds the price HP uses.
- The HP price of each month is set with **Set price**: Manual, Average, Min,
  Max, Median, a single Incident, or Keep (same as the previous month). A new
  month inherits the method of the month before it.
- **Carry-forward** (gear menu) fills the empty months after an incident's last
  real price. Carried prices are shown in yellow and are not stored.
- **Set baseline** defines the reference price and the month it takes effect.
  - MoM % compares with the previous month.
  - Cum % compares with the baseline that covers that month.
  - The baseline price can be typed in, or calculated once (average, median,
    max or min) from the HP prices of a period you choose, in fiscal quarters
    or months. Either way it is saved as a fixed number.
  - **QoQ**, **HoH** and **YoY** baselines are automatic: every fiscal quarter
    (or half-year, or year) uses the average, median, max or min HP price of the one before
    it, and this continues for new months.
  - Fiscal year starts in November: Q1 Nov–Jan, Q2 Feb–Apr, Q3 May–Jul,
    Q4 Aug–Oct. H1 is Q1 + Q2, H2 is Q3 + Q4.
- The list shows Current price, Forecast price (the last month of the range),
  Latest baseline and the method applied.
- **Avg. QoQ** compares the average price of a whole fiscal quarter with the
  quarter before it, shown as one cell per quarter under each incident.
- Click or drag across price cells to see Count, Average, Sum, Max, Min and
  Std dev at the bottom right, like in Excel.
- **Import prices** loads many prices from an Excel file. Download the template
  from the same dialog; you get a preview before anything is saved.
- The copy icon duplicates a material with its range, incidents, prices,
  Set price methods and baselines.

### Key component and Feature Value

- A Key component is a set of raw materials, each with a percentage.
- A Feature Value is a set of Key components, each with a percentage.
- The percentages do not need to add up to 100.
- Total MoM % and Cum % are the weighted sum of the items. When an item is
  missing a price or a baseline the total is left blank, and hovering over it
  tells you what is missing.
- Avg. QoQ is weighted the same way, with one value per fiscal quarter.
- The copy icon duplicates a Key component or Feature Value with the same items
  and percentages. The copy points to the same items; they are not duplicated.

### Excel export

Every material, Key component and Feature Value can be exported with the green
sheet icon. You choose the months first, within the months the item has data
for. A Feature Value export starts on the first month of a fiscal quarter.

- A material is one sheet: its baselines on top, then prices, MoM %, Cum %,
  Avg. QoQ and the baseline that applies to each month.
- A Key component file has its own sheet, one sheet for each of its materials,
  and a Composition sheet at the end.
- A Feature Value file starts with a Summary sheet, then its own sheet, one
  sheet for each Key component and each material, and the Composition sheet.
- MoM %, Cum % and Avg. QoQ are on the same sheet. Percentages are green when
  up and red when down. Month headers are grey for past months and blue for the
  current month.

The Summary sheet of a Feature Value lists every material under every Key
component with its **BOM %** (material share in the component × component
share in the Feature Value).

**Export with comparison** adds columns to the Summary sheet. Each comparison is
a pair of periods, and each period is a range of fiscal quarters or of months,
for example `FY24Q1-FY24Q2 vs FY26Q4-FY27Q1` or `FY26Q4 vs 2026/11-2026/12`.
You can add as many as you need. Each one adds:

- **Material cost up %**: the average HP price of the second period against the
  average of the first period.
- **FV cost up % (Estimated)**: Material cost up % × BOM %.

## Sharing with a team

Put the whole folder in a SharePoint or OneDrive library that everybody syncs,
and let each person run `start.bat` on their own PC.

- Only one person can edit at a time. Everybody else opens in **view only**
  mode, with a banner that shows who is editing or who edited last.
- Editing is released when the editor logs out or closes the browser tab.
- If the editor's PC went silent for 10 minutes, others can start editing.
  **Take over editing** is also available at any time.
- Wait for OneDrive to finish syncing before you start editing. The program
  warns you when the local data is not the latest saved version.
- A view-only page does not refresh by itself. Reload it to see new data.

## Data and backup

| Path | Content |
| --- | --- |
| `data/tracker.db` | All data (SQLite) |
| `data/lock.json` | Who is editing right now |

Copy `data/tracker.db` to back up. The `data` folder is not part of the git
repository.

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Vite dev server for the page (start the API with `npm start` too) |
| `npm run build` | Build the page into `dist/` |
| `npm start` | Run the server on port 5177 |
| `npm test` | Run the calculation tests |

After changing files in `src/`, run `npm run build` again. After changing files
in `server/`, restart the program.

Environment variables:

| Name | Purpose |
| --- | --- |
| `PORT` | Port to listen on (default 5177) |
| `TRACKER_DATA_DIR` | Folder for the database and the lock file |
| `OPEN_BROWSER=1` | Open the browser on start |
| `AUTO_EXIT=1` | Stop the program when the last browser tab closes |

Built with Node.js, Express, the built-in `node:sqlite` module, ExcelJS, React
and Vite.
