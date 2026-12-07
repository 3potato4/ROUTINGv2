# Release log

All shipped updates are labeled **V.#** (consecutive integers). Bump `shared/releaseVersion.ts` and add a section here on each release.

## V.7

- Manifests show each rep by first name only, without the last name or territory.
- The rep name and phone sit under the depart time.

## V.6

- Delivery dates follow the upcoming delivery weekday, including today.
- Removing a stop keeps the built route: same trucks and the same order of the remaining stops.
- NEPA routes with fewer than 10 stops start on one truck. Additional trucks can still be added.
- Manifest drops the batch id, depot line, and printed time.
- Manifest names the account column Account, shows each account’s rep, and lists those reps with phone numbers at the top.
- The manual-route banner uses the same light warning colors as the rest of the app.

## V.5

- The customer-database route menu defaults to the route shared by the most selected accounts.
- Cooler, higher-contrast colors. The route board matches the sidebar, and stop cards are a lighter gray.

## V.4

- Additional orders add a stop box under the account (ORDER 2, ORDER 3, …) with zero drive and service time.
- Delivery manifest drops the Orders column and uses the same stop name as the route list.
- Driver name and phone on each truck or day’s manifest.
- Cream and burgundy colors aligned with the account health app.
- Run day menus wide enough for the full weekday name.

## V.3

- Delivery manifest **Show ETAs** toggle (preview, print sheet, and PDF). Off by default.

## V.2

- Consecutive **V.#** release labels (`shared/releaseVersion.ts`, `CHANGELOG.md`, project rule).
- **ReleaseVersionBadge** in the app header (and on loading/error screens); `releaseVersion` on `/api/health`.

## V.1

- Prefer Outfield **Latitude / Longitude** on CSV upload (skip upload-time Google Geocoding when coords are present).
- Outfield Account ID in customer ids (`outfield-…`).
- Partial CSV import, clear-data UX, cross-route and Western Philly routing fixes (prior work through `fba70f0`).
