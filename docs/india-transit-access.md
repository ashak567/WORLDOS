# Indian Transport Data Access & Authorization Guide

WORLDOS strictly separates Indian transit operators and never scrapes protected consumer portals or fabricates synthetic vehicles. Every unconfigured Indian operator remains explicitly `unavailable` via `GET /transit/india/status` and in the Intelligence Dock.

## 1. Indian Railways (CRIS / NTES)
- **Operator ID:** `in-railways-cris-ntes` (`mode: train`)
- **Provider to contact:** Centre for Railway Information Systems (**CRIS**) / IRCTC Rail Data Services (**RDS**), Ministry of Railways (`https://cris.org.in/`).
- **Required agreement:** Formal institutional or commercial data-sharing agreement and security compliance review (e.g., CERT-In / CRIS onboarding). Open Government Data (`data.gov.in`) hosts static historical datasets only and does **not** expose real-time NTES running status.
- **Position model:** Station-event based running updates (station code, scheduled/actual/expected arrival & departure, delay minutes, cancellations) rather than continuous locomotive GPS.
- **Required environment variables:**
  - `WORLDOS_INDIAN_RAILWAYS_API_URL`
  - `WORLDOS_INDIAN_RAILWAYS_API_KEY`
  - `WORLDOS_INDIAN_RAILWAYS_PARTNER_ID`

## 2. Bengaluru Metropolitan Transport Corporation (BMTC)
- **Operator ID:** `in-bmtc-bengaluru` (`mode: bus`)
- **Official Registry:** India Urban Data Exchange (**IUDX** / `https://catalogue.iudx.org.in/`), coordinated with DULT Bengaluru, served on Resource Server `https://rs.cos.iudx.org.in`.
- **Verified IUDX Catalogue UUIDs (`accessPolicy: SECURE`, `apdURL: acl-apd.iudx.org.in`):**
  - `live-bus-position-bmtc`: `8a9c53c2-7291-454e-b173-2d9bfe893eb1` (`observationDateTime`, `position.{latitude,longitude,bearing}`, `trip.{trip_id,route_id,start_time}`, `vehicle.{id,label}`, `stop_id`, `current_status`)
  - `routes-bmtc`: `4dd18ca8-40ef-4560-a1f4-0a9483e7ece4`
  - `trips-bmtc`: `bdcee88b-241e-4a4a-a03e-8bba08688028`
  - `stop-bmtc`: `391fc82e-6bf3-409a-9ed7-36656a96e9c0`
  - `calendar-bmtc`: `ca935a3d-1c90-4e00-9788-c80148fae185`
  - `agency-bmtc`: `79d5198b-f534-4b46-baad-318fb54fa44d`
- **Required agreement:** Registered IUDX consumer credentials and BMTC/DULT data-provider ACL consent for `SECURE` resources.
- **Required environment variables:**
  - `WORLDOS_IUDX_CLIENT_ID`
  - `WORLDOS_IUDX_CLIENT_SECRET`
  - `WORLDOS_IUDX_BMTC_TOKEN`
  - `WORLDOS_IUDX_RESOURCE_SERVER_URL` (defaults to `https://rs.cos.iudx.org.in`)

## 3. Karnataka State Road Transport Corporation (KSRTC)
- **Operator ID:** `in-ksrtc-karnataka` (`mode: bus`) — strictly separate identity from BMTC.
- **Scope:** Intercity state buses, Bengaluru departures/arrivals, terminals, routes, intermediate stops, scheduled and actual/estimated arrival times.
- **Verified Catalogue Audit:** Searching `api.catalogue.iudx.org.in` returns `0` KSRTC resources.
- **Provider to contact:** Karnataka SRTC ITS / AWATAR partner division (`https://ksrtc.karnataka.gov.in/`).
- **Required agreement:** Direct operator data-sharing MoU / partner API access key.
- **Required environment variables:**
  - `WORLDOS_KSRTC_API_URL`
  - `WORLDOS_KSRTC_API_KEY`
