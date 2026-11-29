# Testing notes: Yash

Date: 2026-11-24
Branch: Yash (merged with main at 7880818)

## What I tested
- Business verification: register, submit, admin approve/reject/more info, resubmit
- API key lock until approval (HTTP 412 business_not_approved)
- Dashboard: deliveries, notifications bell, API logs, overview numbers

## How
- Automated: python manage.py test public_api accounts developer
- Manual: ran backend and frontend locally and used the admin panel

## Result
- Automated: 60 of 120 tests ran and passed before I stopped the run (slow database connection). Full run still to do.
- Manual: verification flow and dashboard checked in the browser.
