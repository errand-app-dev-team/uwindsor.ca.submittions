# Aerrand Developer API

**Team PortKey (Group 9) · COMP 8967 · University of Windsor · Fall 2026**
**Business partner:** Aerrand Technologies Inc.

---

## What is Aerrand?

Aerrand is a delivery company in Windsor, Ontario. It helps people buy and sell used items safely. A trusted driver picks up the item, checks it, and delivers it, so buyers and sellers never have to meet a stranger.

## What problem are we solving?

Right now, if a business wants Aerrand to deliver something, a person has to:

1. Log in to Aerrand's website
2. Fill out a form by hand
3. Pay on a payment page

This is slow and does not work for businesses that get many orders every day.

**Our goal:** let a business book deliveries **directly from its own software**, automatically, with no person clicking buttons.

## What are we building?

We are building an **API**: a way for one computer program to talk to another.

Think of it like a **USB port**. Any business can "plug in" its online store or app and start sending delivery orders to Aerrand.

To use the API, each business gets an **API key**. An API key is like a **secret password for software**. It proves "I am Acme Store, and I am allowed to book deliveries."

## How does it work?

```mermaid
flowchart LR
    A[Business software] -->|1. Sends order + API key| B[Aerrand API]
    B -->|2. Checks the key| C{Key OK?}
    C -->|No| D[Request blocked]
    C -->|Yes| E[Calculates price and books delivery]
    E --> F[Driver gets the job]
    F -->|3. Picks up and delivers| G[Updates sent back to the business]
```

In simple steps:

1. The business's software sends a delivery request with its API key.
2. Aerrand checks that the key is real and allowed.
3. Aerrand calculates the price **itself**. The business cannot change the price.
4. The money is taken from the business's prepaid wallet.
5. A driver accepts the job, picks up the item, and delivers it.
6. At each step, Aerrand sends an automatic message (a **webhook**) to the business, like "driver accepted" or "delivered."

## How the price is worked out

Prices follow Aerrand's **Pricing Engine Specification v2.0**. All amounts are in CAD.

| Part | Rule |
|---|---|
| Drop bases | $8.00 for the first stop, $3.50 for each extra stop (up to 5 stops) |
| Distance | The first 3 km are free, then $1.25 per km of the driving route |
| Parcel size | Per parcel: Small $0, Medium $2, Large $18, XL $35 |
| Handling | 4 parcels per stop are included, then $0.50 for each extra parcel |
| Tax | 13% HST on top |

Example from the spec: 4 stops, 16 km, one Medium parcel per stop = $42.75 + $5.56 HST = **$48.31**.

- A route with **2 or more Large/XL parcels** needs a van or truck.
- The **Aerrander earns** the higher of 67% of the price (before tax) or $3.25 per stop + $0.80 per km. Tips are not included.
- Addresses outside Windsor are refused and never priced.
- Every number can be changed by an Aerrand admin in **Admin > Pricing**, without a new deploy.
- Cancellation fees will follow Aerrand's Cancellation & Modification Specification. Until we have it, a cancelled delivery is refunded in full.

## Main features

| Feature | What it means in simple words |
| --- | --- |
| API keys | Businesses get a secret key to use the API. Keys can be turned off right away if stolen. |
| Price quotes | A business can ask "how much will this cost?" before booking. |
| Book deliveries | Create a delivery with one or more drop-off stops in a single request. |
| Automatic payment | The cost is paid from the business's prepaid wallet. No one needs to click "Pay." |
| Tracking | A business can check where its delivery is at any time. |
| Cancel | A business can cancel a delivery. Aerrand's normal cancellation fee rules apply. |
| Webhooks | Aerrand sends automatic updates to the business when something happens. |
| Safety rules | No duplicate orders, limits on how many requests a business can send, and each business can see only its own deliveries. |

## Keeping things safe

- **Keys are never saved in plain form.** We store only a scrambled (hashed) version, like how websites store passwords.
- **Prices are always calculated by Aerrand**, never by the business.
- **Each business sees only its own data.** It cannot see or cancel another business's orders.
- **Private details** like customer names and phone numbers are never written to log files.
- **Test mode** lets businesses try everything without real drivers or real money.

## Technologies we use

| Tool | What it does |
| --- | --- |
| Python + Django REST Framework | Runs the main API |
| Node.js | Runs the part that talks to the driver app |
| MongoDB | Stores the data (orders, keys, events) |
| Redis | Counts requests to stop overuse |
| Stripe | Handles payments |
| React + TypeScript | Builds the business dashboard screens |
| Docker | Runs everything the same way on every computer |
| GitHub Actions | Tests our code automatically |
| OpenAPI / Redoc | Creates easy-to-read API documentation |

## Project plan

We work in **1-week sprints**.

| Sprint | What we will do |
| --- | --- |
| 1 | Set up the repo, project board, and local setup. Set up automatic testing. |
| 2 | Design the database. Build API key creation and checking. |
| 3 | Build price quotes and make sure they match Aerrand's dashboard prices. |
| 4 | Build delivery booking with wallet payment. |
| Later | Webhooks, tracking, cancel, dashboard screens, documentation, and final testing. |

📋 **Track our progress:** [GitHub Project Board](https://github.com/users/pruthvi4344/projects/1)

## Team

| Name | GitHub | Role |
| --- | --- | --- |
| Pruthviraj Rathod | [@pruthvi4344](https://github.com/pruthvi4344) | Team Leader · API keys and login checks |
| Deep Mistry | [@deepmistry01](https://github.com/deepmistry01) | Price quotes, booking, and payments |
| Devarsh Patel | [@Devarsh-P](https://github.com/Devarsh-P) | Webhooks (automatic updates) |
| Yash Prajapati | [@Yash8418](https://github.com/Yash8418) | Dashboard screens, documentation, and testing |

## How we work together

1. **Pick a task** from the project board and assign it to yourself.
2. **Create a new branch** for your task, for example `feature/api-key-creation`.
3. **Write your code and tests.**
4. **Open a Pull Request** and link the task, for example `Closes #12`.
5. **Get one teammate to review** before merging.
6. **Never push directly to `main`.**

## How to run the project

You need **Python 3.12+**, **Node.js 20.12+** and a **MongoDB Atlas** connection string. Use three terminals.

**1. Backend (API) on port 8000**

```
cd backend
python -m venv .venv
.venv\Scripts\activate            # Mac/Linux: source .venv/bin/activate
pip install -r requirements.txt
copy .env.example .env             # fill in MONGODB_URI and the secrets (see the comments in the file)
python manage.py migrate
python manage.py create_admin admin "YourStrongPassword" --name "Your Name"
python manage.py runserver 8000
```

**2. Dashboard and admin console on port 5173**

```
cd frontend
npm install
npm run dev
```

**3. Demo store on port 5174 (optional)**

```
cd demo-store
npm install
npm run dev
```

Then open http://localhost:5173 (business dashboard), http://localhost:5173/admin (admin console), http://localhost:5173/driver (driver app) and http://localhost:5174 (demo store).

**Live version:** dashboard https://aerrand-api.netlify.app · API https://aerrand-developer-api.onrender.com/v1

## How to test

```
cd backend
python manage.py test
```

The backend has 135+ automated tests (API keys, quotes and pricing, booking, wallet, webhooks, emails, admin pages). For a step-by-step manual test of the API with curl, see [docs/API_TESTING.md](docs/API_TESTING.md). The full user manual is in [docs/Final-Report-Group9.pdf](docs/Final-Report-Group9.pdf) (Part B).

## Status

✅ **Complete.** Delivered to Aerrand Technologies on November 27, 2026.

Everything is built, tested and deployed.

---

*This project is part of the University of Windsor Master of Applied Computing Industry Partnership Program, built with Aerrand Technologies Inc.*
