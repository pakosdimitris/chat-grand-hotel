# ChatGPT Grand Hotel — In-Room Dining

A standalone, responsive hotel room-service application with a local Node.js backend and durable room-scoped order storage. All catalog artwork and fonts are bundled. No external API, database server, payment gateway, cloud account, dependency installation from the internet, or browser extension is needed.

## 1. Architecture & stack justification

- **Frontend:** semantic HTML5, CSS Grid/Flexbox and custom design tokens, native JavaScript ES modules. Native dialogs supply keyboard focus containment and Escape behavior.
- **Backend:** Node.js 20+ native HTTP server; JSON REST routes, structured client/server validation, same-origin asset serving, and security headers.
- **State:** a centralized application state; browser-local storage key per room for cart and preferences. Orders always come from the backend, scoped by room.
- **Pricing:** shared pure integer-cent module, imported by both client and API. The server independently resolves IDs and option deltas from its own menu seed, never accepting client-supplied prices.
- **Persistence:** local JSON file initialized from an empty seed on first start. A serialized mutation queue clones the current state, flushes a uniquely named temporary file, atomically renames it to the destination and publishes the committed snapshot. Reads also use the queue. The original data is never overwritten if its top-level schema is unreadable or invalid.
- **Live tracking:** five-second room-order polling. A simulation endpoint persists each stage transition and timestamp. No external push service or socket infrastructure.
- **Accessibility:** keyboard-operable controls, semantic landmarks, focus indicators, dialog titles, field labels and validation messages, live announcements, reduced-motion support, responsive styles, high-contrast color tokens, and a light/dark theme. A formal WCAG conformance audit is still recommended.

### Alternatives considered

| Alternative | Trade-off |
| --- | --- |
| React + Express | Strong ecosystem and component conventions; adds build/runtime dependencies and complexity not needed for this project. |
| SQLite | Offers transactional persistence, indexing and excellent durability at higher volumes. JSON is transparent, flexible, and dependency-free for a single Node process. For production expansion use SQLite or a database rather than multiple processes sharing JSON. |
| WebSockets/SSE | Push updates are more immediate, but add reconnect and connection-management work; polling every five seconds is adequate for this demo. |

**Scope:** intended as a self-contained, single-instance demonstration that can run locally or on one trusted host. Room-number context is not guest authentication, and simulation is not an authenticated staff workflow. A real hotel rollout needs verified guest identity, staff roles, authorization, privacy/retention policy, TLS, backups and payment integration.

## 2. Design

An understated boutique hotel aesthetic: forest green (#344d38), warm ivory (#f7f5ef), antique gold accents (#ac7b42) and charcoal (#252d23). Locally bundled Cormorant Garamond and DM Sans fonts are distributed under their accompanying font licenses. Generated food photographs form a precisely aligned 4×4 CSS contact sheet; every image has a gradient and emoji fallback, and the hero also has a fallback. No external image requests are made.

## 3. File tree

```text
grand-hotel/
├── .gitignore
├── package.json
├── package-lock.json
├── README.md
├── data/
│   ├── menu.json             # 16 dishes, options, extras and availability
│   ├── orders.seed.json      # clean initialization seed
│   └── orders.json           # automatically generated on first start (not shipped)
├── public/
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   ├── menu-art.png
│   ├── favicon.svg
│   └── fonts/
│       ├── serif.ttf
│       ├── sans.ttf
│       ├── sans-bold.ttf
│       ├── CormorantGaramond-LICENSE.txt
│       └── DMSans-LICENSE.txt
├── shared/
│   └── pricing.js
├── server/
│   ├── index.js
│   ├── store.js
│   └── validation.js
├── scripts/
│   └── check-build.js
└── tests/
    └── api.test.js
```

## 4. Setup and run

Requirements: Node.js **20 or later**, a modern browser, and a writable data directory. npm is included with Node. The application uses no npm dependencies.

From a terminal, open the extracted grand-hotel directory.

```bash
npm ci --ignore-scripts --offline
npm run dev
```

Open **http://127.0.0.1:3000** in a browser. `npm run dev` restarts the server when source modules change. The server seeds `data/orders.json` if missing. The file is not tracked in version control.

For production (single machine):

```bash
npm run build
npm test
npm start
```

There is no bundling/transpilation: `npm run build` validates required assets, menu shape and JavaScript syntax; the original assets are production assets. `npm start` starts the server without a watcher. The default host is **127.0.0.1** and port **3000**. Set `PORT`, `HOST`, or `DATA_FILE` environment variables to override them. Use a single Node process per data file. For deployment beyond localhost, use a reverse proxy with TLS and add real authentication first; do not make room numbers publicly accessible.

Examples:
```bash
PORT=8080 npm start
DATA_FILE=/tmp/hotel-order-demo.json npm start
```
PowerShell examples:
```powershell
$env:PORT="8080"; npm start
$env:DATA_FILE="$env:TEMP\hotel-order-demo.json"; npm start
```
Stop the server with Ctrl+C. Restart using the same data file and orders remain intact. Don't delete `data/orders.json` unless intentionally resetting a demo; back it up to preserve records.

## 5. API contract

All API request bodies that contain data are JSON with `Content-Type: application/json`. Monetary values are integer euro cents. Every room must be an integer from 101 to 9999. The frontend and backend share one origin; cross-origin browser POST mutations are rejected. No permissive CORS headers are sent.

| Method | Route | Request / response |
| --- | --- | --- |
| GET | /api/menu | Returns `{categories, items}`, including item availability, price, preparation minutes, dietary labels, required option choices and optional extras. |
| GET | /api/kitchen | Returns `{open, estimate, slots, serverTime}`. Demo kitchen is always open. ISO-8601 slots are half-hour boundaries beginning at least 45 minutes ahead. |
| POST | /api/quote | Accepts `{lines, promoCode, tip}`; returns canonical line snapshots, totals, promoCode and tip. |
| GET | /api/rooms/:room/orders | Returns `{orders, activeCount}` for this room only. |
| POST | /api/rooms/:room/orders | Accepts quote fields plus roomNumber, guest, delivery, paymentMethod, ecoCutlery, deliveryInstructions. Returns `{order}`, HTTP 201. |
| GET | /api/rooms/:room/orders/:id | Returns `{order}` if the order belongs to the room, otherwise 404. |
| POST | /api/rooms/:room/orders/:id/cancel | No body required. Returns `{order}`. Only Order Received may be cancelled; other states return 409. |
| POST | /api/rooms/:room/orders/:id/advance | No body required. Returns `{order}`, advancing one stage. Cancelled or Delivered return 409. |

Status codes: 200 success; 201 order created; 400 malformed JSON/content type; 403 room mismatch or untrusted origin; 404 unknown item, endpoint or room-specific order; 405 method unsupported; 409 unavailable item or disallowed transition; 413 request too large; 422 validation failure; 500 generic server failure. A typical error:

```json
{
  "error": {
    "code": "PROMO_REJECTED",
    "message": "SUITE10 requires a subtotal of at least €40.00.",
    "fields": {
      "promoCode": "SUITE10 requires a subtotal of at least €40.00."
    }
  }
}
```

### Data schema

**Menu** (`data/menu.json`): object containing categories (string array) and items (array). Each item has `id, name, category, price, prepMinutes, dietary, description, optionGroup, options, extras, available, featured, artIndex, emoji`. Each option/extra has `id, label, delta`.

**Order store** (`data/orders.json`):
```json
{
  "schemaVersion": 1,
  "orders": []
}
```

When a guest places an order, each entry in orders contains all the following fields:

| Field | Type / meaning |
| --- | --- |
| id | String, unique ORD-prefixed cryptographic UUID. |
| roomNumber | Integer, canonical room 101–9999. |
| guest | Object containing `fullName`. |
| lines | Array of canonical snapshot objects: itemId, name, optionId, optionLabel, extraIds, extraLabels, notes, quantity, unitPrice, lineTotal. |
| totals | Object: subtotal, discount, deliveryFee, taxable, vat, tip, total, promotion. Promotion contains code, valid, discount, freeDelivery (reason for invalid preview). |
| promoCode | Normalized applied promo (or empty string). |
| tip | `{type: "percent" or "custom", value: integer}`; custom value is cents. |
| delivery | `{type: "asap" or "scheduled", slot: ISO string or null}`. |
| paymentMethod | room, card, or wallet. Selection is simulated. |
| ecoCutlery | Boolean (true = skip disposable cutlery). |
| deliveryInstructions | String, up to 500 characters. |
| status | Order Received, Kitchen Preparing, On the Way, Delivered, or Cancelled. |
| stage | Integer 0–3; cancellation preserves the stage at which it occurred. |
| timeline | Array of `{status, at}` events with server ISO timestamps. |
| createdAt, updatedAt | Server ISO timestamp strings. |
| cancelledAt | Server ISO timestamp or null. |

**Concurrency:** All order reads and writes are queued in one process; only a successfully persisted copy is published. The temp file lives next to the destination, uses exclusive creation, gets fsync, then atomic rename and a directory fsync when supported. The same queue covers cancellation and advancement, so conflicting simultaneous mutations see the latest committed order. Use exactly one running server per data file. No database or file lock between multiple processes is claimed.

**Room cart:** `localStorage["grand.cart.<room>"]` contains raw line IDs, option IDs, extra IDs, trimmed notes, quantity, normalized promo and tip. `grand.room` stores the active room and `grand.theme` stores appearance. If localStorage is unavailable, the cart works in memory for the active session. Cart data is browser-local; orders are persisted server-side, including across incognito sessions.

## 6. Pricing details

For each line, unit price = backend base price + required option delta + sum of extra deltas. Line total = unit price × quantity. Exact configurations merge; notes and extras are included in identity.

- VIP15: rounded 15% subtotal discount.
- SUITE10: €10 discount only when original subtotal ≥ €40.
- FREEDEL: delivery fee waived regardless of subtotal.
- Delivery fee: €5, waived when pre-discount subtotal ≥ €50 or FREEDEL applies.
- VAT = round((subtotal − discount) × 13 / 100) cents.
- Percentage tip = round((subtotal − discount) × selected percentage / 100) cents, excluding delivery and VAT. Custom tips are integer cents, €0–€10,000.
- Grand total = subtotal − discount + delivery fee + VAT + tip.
- Promo codes are exclusive (one at a time). When SUITE10 falls below its threshold, the preview automatically removes it and shows a notice; backend rejects an invalid submitted promo.
- Order receipt stores these server-computed values so historical prices remain accurate even if the menu changes later.

## 7. Verification

### Automated tests

```bash
npm test
```

Twelve tests check menu shape and sold-out seed, integer-cent maths and variant identity, forged-price rejection, malformed and invalid requests, schedule slots and quote validation, variant merging, room isolation across all endpoints, cancellation and stage transitions, parallel writes and restart durability, competing status mutations, origin protection and traversal prevention, and the HTML/JS/CSS/font/image asset routes.

### Manual browser checks

1. Open the menu at 1280px, then resize browser/device emulation to 768px and 375px; verify no horizontal overflow. Switch to dark mode.
2. Filter by Breakfast and use search; clear filters, sort by price/prep time. The Artisan Vanilla Gelato is sold out.
3. Customize the Grand Smash Burger, add Sweet Potato Fries and Extra Patty, then add notes. Add the same configuration twice and verify it merges. Add with a different note and verify separate line items.
4. Switch between Room 204 and Room 305; cart and order badge must remain room-specific. Refresh and verify that each room's cart survives.
5. Put at least €40 in the cart and apply SUITE10. Remove items until subtotal is under €40; discount must automatically disappear with a clear message. Try VIP15, FREEDEL, a custom tip and an invalid promo.
6. Checkout: submit without name, then enter a valid name, choose a future schedule slot (or ASAP), choose a payment method, toggle eco cutlery and place the order. The cart clears and live tracking opens.
7. Cancel a newly received order. It appears in that room's history. Place another order, simulate the first stage transition, and confirm cancellation is unavailable. Simulate through Delivered.
8. Refresh or restart the server; verify the receipt and stage remain. Open the same room in an incognito browser (same server URL): orders persist, while the browser-local cart is independent.
9. Reorder a previous order; only live-available configurations are added to that room's cart.
10. Open dialogs using keyboard, tab through controls, press Escape; verify focus visibility and no background interaction. Enter literal HTML such as <img src=x onerror=alert(1)> in notes and verify it displays only as text. Inspect the browser console.

### curl checks (Bash, macOS/Linux)

With the server running, all of the following target the local server. They create demo orders; use a separate DATA_FILE if you do not want them in your ordinary demo order history.

```bash
BASE=http://127.0.0.1:3000
curl -s "$BASE/api/menu"
curl -s "$BASE/api/kitchen"

# Intentionally forge prices. Expected total = 5013 cents (€50.13).
# 2 x €22.50 burger; 15% discount €6.75; €5 fee; VAT €4.97;
# 5% tip on €38.25 = €1.91.
curl -s -X POST "$BASE/api/rooms/204/orders" \
  -H 'Content-Type: application/json' \
  -d '{
    "roomNumber":204,
    "lines":[{"itemId":"burger","optionId":"o1","extraIds":[],
      "quantity":2,"notes":"No salt","unitPrice":1,"lineTotal":2}],
    "promoCode":"VIP15","tip":{"type":"percent","value":5},
    "guest":{"fullName":"API Test Guest"},
    "delivery":{"type":"asap","slot":null},"paymentMethod":"room",
    "ecoCutlery":true,"deliveryInstructions":"Knock quietly","totals":{"total":1}
  }' > hotel-order-response.json

ORDER_ID=$(node -e 'const d=JSON.parse(require("fs").readFileSync("hotel-order-response.json","utf8"));console.log(d.order.id)')
node -e 'const d=JSON.parse(require("fs").readFileSync("hotel-order-response.json","utf8"));console.log(d.order.totals)'
# Correct room: HTTP 200.
curl -s -w '\nHTTP %{http_code}\n' "$BASE/api/rooms/204/orders/$ORDER_ID"
# Wrong room: HTTP 404. List must never include this order.
curl -s -w '\nHTTP %{http_code}\n' "$BASE/api/rooms/305/orders/$ORDER_ID"
curl -s "$BASE/api/rooms/305/orders"
# Wrong-room cancel/advance: HTTP 404.
curl -s -w '\nHTTP %{http_code}\n' -X POST "$BASE/api/rooms/305/orders/$ORDER_ID/cancel"
curl -s -w '\nHTTP %{http_code}\n' -X POST "$BASE/api/rooms/305/orders/$ORDER_ID/advance"
# Correct room: advance to Kitchen Preparing (200), then cancel (409).
curl -s -w '\nHTTP %{http_code}\n' -X POST "$BASE/api/rooms/204/orders/$ORDER_ID/advance"
curl -s -w '\nHTTP %{http_code}\n' -X POST "$BASE/api/rooms/204/orders/$ORDER_ID/cancel"
# Sold-out configuration: HTTP 409.
curl -s -w '\nHTTP %{http_code}\n' -X POST "$BASE/api/quote" \
  -H 'Content-Type: application/json' \
  -d '{"lines":[{"itemId":"gelato","optionId":"o1","extraIds":[],"quantity":1,"notes":""}]}'
# Below €40 with SUITE10: HTTP 422.
curl -s -w '\nHTTP %{http_code}\n' -X POST "$BASE/api/quote" \
  -H 'Content-Type: application/json' \
  -d '{"lines":[{"itemId":"burger","optionId":"o1","extraIds":[],"quantity":1,"notes":""}],"promoCode":"SUITE10"}'
```

## 8. Self-check and limitations

- 16 original menu items, four categories, one sold-out item, live filters and required options/extras.
- Cart is room-scoped, supports quantity management, identity merging, pricing and promotions, tip, VAT and free-delivery threshold.
- Server validation and authoritative pricing, room ownership checks, cancellation restriction, live stage polling and history.
- Local JSON storage seeded on initialization, serialized writes and atomic rename, restart persistence.
- Native accessible dialogs, responsive mobile/tablet/desktop CSS, theme control, local images and fonts with fallbacks.
- Real payment, authentication, kitchen staffing, stock counts, admin menu editing, idempotent retry across dropped network responses, and production hotel PMS integration are outside this scope. Delivery estimates and kitchen status are demo settings; progression requires the simulation endpoint rather than an actual kitchen service.
- Room scoping alone cannot prevent someone from selecting another room; the API prevents accessing a room's order under a different room context, not unauthorized selection of that room itself. Do not expose this unauthenticated demo to the public internet.
- Scheduled delivery times are supplied relative to the server's clock and presented in the browser's locale/timezone. No capacity booking system is included.
- Verification conducted in the development workspace: static build checks and all 12 API/pricing tests passed. The available browser could not reach the workspace's local server, and the local Chromium executable was unavailable; end-to-end UI flows, actual rendered widths, browser console cleanliness, and full WCAG conformance remain to be verified with the provided browser checklist.
