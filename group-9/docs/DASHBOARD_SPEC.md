# Aerrand developer dashboard: what's in and what's out

Based on the Aerrand Developer API Technical Requirements Document (TRD v1.0), sections 5.1, 5.9, 5.12, 5.13 and SEC-06.

## Pages

| Page | Route | Why it exists | TRD |
| --- | --- | --- | --- |
| Overview | `/dashboard` | Getting-started checklist (account, approval, test key, webhook, test aerrand, go live) and 24-hour numbers. | G1 (first aerrand within 10 minutes) |
| API keys | `/dashboard/api-keys` | Table (name, prefix, Test/Live, permissions, created, last used, status). Create, rotate, revoke. | FR-UI-02, FR-UI-03, FR-KEY-05..09 |
| Webhooks | `/dashboard/webhooks` | Up to 5 endpoints, on/off, send test event, signing secret shown once, delivery log with redeliver. | FR-UI-04, FR-WH-01, 07, 09 |
| API logs | `/dashboard/logs` | Last 7 days of requests: time, method, path, status, time taken, key, request ID. | FR-UI-05 |
| Docs | `/dashboard/docs` | Quickstart plus links to the API reference. | FR-UI-06 |
| Aerrands | `/dashboard/aerrands` | Deliveries from the API and the dashboard, "API" and "Test" badges, order reference, timeline. | FR-UI-07, FR-TEST-02 |
| Wallet | `/dashboard/wallet` | Balance, transactions, top up. Live API bookings are paid from here. | FR-PAY-02, FR-PAY-09 |
| Settings | `/dashboard/settings` | Business, approval status, account, role. | FR-KEY-02 |

## Rules the UI follows
- **Approval gate (FR-KEY-03):** until the business is approved, API keys, Webhooks and API logs show a locked state and a banner explains why. Docs, Aerrands, Wallet and Settings stay open. This applies to test keys too.
- **Show the key once (FR-KEY-05):** after create or rotate, the full key appears in a dialog that can't be dismissed until the user ticks "I've saved this key". After that only the prefix is ever shown.
- **Password check (SEC-06):** create, rotate and revoke ask for the password, then don't ask again for 5 minutes.
- **Rotate (FR-KEY-08):** new key, same name and permissions, old key keeps working for 24 hours (status "Rotating").
- **Revoke (FR-KEY-07):** immediate and permanent, with a confirm dialog naming the key.
- **Limits:** 10 active keys per environment (FR-KEY-09), 5 webhook endpoints (FR-WH-01), https-only webhook URLs.
- **Test data (FR-TEST-02):** one "Show test data" switch in the top bar. Test items carry a "Test" badge.
- **Permissions (FR-AUTH-03):** quotes:read, aerrands:read, aerrands:write, aerrands:cancel, wallet:read, webhooks:manage. All on by default.

## Deliberately left out (and why)
- **Booking deliveries from this dashboard:** the TRD says the existing dashboard keeps its own booking flow (non-goal). Our portal is for integrating, not for booking by hand.
- **Team members and roles screen:** the TRD defines roles (FR-KEY-02), but v1 has one owner per business. Add later.
- **IP allowlist and key expiry editing after creation:** expiry is set when creating. IP allowlist is optional in the TRD; add when the backend supports it.
- **Revoke-all panic button (FR-KEY-13):** a "Could" item. Settings explains how to revoke a leaked key instead.
- **Admin screens (FR-ADMIN-*):** approving businesses and admin revoke belong in a separate admin app. Use the Django admin for now.
- **Charts and analytics:** not in the TRD. The Overview numbers are enough for v1.
- **Card on file, invoices:** Phase 2 and Phase 3 in the TRD.

## Backend endpoints each page needs (TRD FR-UI-08)
All dashboard endpoints use the logged-in user's session or token, never an API key.

| Function in `dashboardApi.ts` | Endpoint |
| --- | --- |
| `listKeys` | `GET /custom-user/api-keys/` |
| `createKey` | `POST /custom-user/api-keys/` (returns the full key once) |
| `rotateKey` | `POST /custom-user/api-keys/<id>/rotate/` |
| `revokeKey` | `DELETE /custom-user/api-keys/<id>/` |
| `confirmPassword` | `POST /custom-user/confirm-password/` (new, for SEC-06) |
| `listEndpoints`, `createEndpoint` | `GET/POST /custom-user/webhooks/` |
| `setEndpointEnabled`, `deleteEndpoint` | `PATCH/DELETE /custom-user/webhooks/<id>/` |
| `sendTestEvent` | `POST /custom-user/webhooks/<id>/test/` |
| `listDeliveries` | `GET /custom-user/webhooks/<id>/deliveries/` |
| `redeliver` | `POST /custom-user/webhooks/<id>/deliveries/<delivery_id>/redeliver/` |
| `listLogs` | `GET /custom-user/api-logs/` |
| `listAerrands` | `GET /custom-user/aerrands/?channel=business,api&test=<bool>` |
| `getWallet` | `GET /custom-user/wallet/` |

Build order: API keys first (your Sprint 2 demo), then `GET /v1/me` with an API key, then webhooks, logs, aerrands, wallet.
