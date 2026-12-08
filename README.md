# Uber Ride Matching & Dispatch Engine

A real-time ride-dispatch backend that matches riders with nearby drivers using Redis geospatial indexing, assigns drivers with concurrency-safe atomic operations, and streams live ride and location updates over Socket.IO.

**Stack:** Node.js, Express, Redis GEO, Socket.IO, MongoDB, Docker

## Highlights

| Metric | Result |
|---|---|
| Match latency | <100ms p95 across 10,000+ simulated drivers |
| Double allocations | 0 across 5,000 concurrent ride requests |
| Live tracking | Real-time driver and ride updates via Socket.IO |

## The problem

Dispatch looks simple (find the nearest driver) until many riders request at the same time. Two problems make it hard:

1. **Speed:** finding nearby drivers among thousands must stay fast, so a naive database scan does not work.
2. **Correctness:** when concurrent requests compete for the same nearby driver, a read-then-write assignment lets two riders claim one driver. The check and the claim must happen as a single atomic step.

## Architecture

```
 Driver apps                                    Rider apps
     |  location updates                            |  ride requests
     v                                              v
+------------------+                         +------------------+
|  Socket.IO       |                         |  REST API        |
|  (realtime)      |                         |  (Express)       |
+------------------+                         +------------------+
     |                                              |
     | GEOADD                                       v
     |                                     +------------------+
     |                                     |  Dispatch Engine |
     |                                     |  - candidates    |
     |                                     |  - matching      |
     |                                     |  - assignment    |
     |                                     +------------------+
     |                                         |            |
     |        1. find nearby drivers           |            | 3. persist ride
     v                                         v            v
+--------------------------------+       +------------------------+
|  Redis                         | <---- |  Lua script            |   +-----------+
|  - GEO index (driver location) |  2.   |  (atomic claim driver) |   |  MongoDB  |
|  - driver availability state   |       +------------------------+   |  rides,   |
+--------------------------------+                                    |  users    |
                                                                      +-----------+
                      4. emit ride status to rider and driver over Socket.IO
```

## Dispatch flow

1. A driver connects and streams location updates, which are stored in a Redis GEO index.
2. A rider requests a ride through the REST API.
3. **Candidate search:** the engine queries the GEO index for available drivers within a radius of the pickup point.
4. **Matching:** candidates are ranked, with the closest driver tried first.
5. **Atomic assignment:** a Lua script checks that the driver is still available and claims them in one Redis operation. If it fails, the next candidate is tried.
6. The ride is persisted in MongoDB and both parties are notified over Socket.IO.

## Key design decisions

| Problem | Approach | Why |
|---|---|---|
| Fast nearby-driver lookup | Redis geospatial index | In-memory radius queries stay fast with thousands of drivers |
| Two riders claiming one driver | Atomic assignment via Lua script | Redis runs a script as one uninterrupted operation, so check and claim cannot interleave |
| Losing a race for a driver | Fall through to the next candidate | A failed claim is a normal outcome, not an error |
| Live tracking | Socket.IO | Push updates instead of polling |
| Durable ride records | MongoDB | Redis holds live state, MongoDB holds history |

## Concurrency guarantee

Without atomicity, two requests can interleave like this:

```
Request A: reads driver D as available
Request B: reads driver D as available
Request A: assigns D to rider A
Request B: assigns D to rider B     <-- double allocation
```

The assignment script (`src/dispatch/assignment.lua`) performs the availability check and the claim as one atomic step, so only one request can win a given driver. The loser moves on to the next candidate.

This was verified under load: **0 double allocations across 5,000 concurrent ride requests.**

## Getting started

### Prerequisites

- Node.js 18+
- Docker and Docker Compose

### Run locally

```bash
git clone <repo-url>
cd uber-ride-dispatch-engine
cp .env.example .env
docker compose up --build
```

This starts the API, Redis, and MongoDB.

### Seed drivers and simulate traffic

```bash
# populate Redis with simulated drivers
node scripts/seed-drivers.js

# generate ride requests
node scripts/simulate-rides.js
```

### Environment variables

| Variable | Description |
|---|---|
| `PORT` | API port |
| `MONGO_URI` | MongoDB connection string |
| `REDIS_URL` | Redis connection string |
| `SEARCH_RADIUS_KM` | Radius for candidate driver search |
| `JWT_SECRET` | Secret for auth middleware |

> Keep this table in sync with `.env.example`.

## API

Base URL: `http://localhost:3000/api`

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/rides` | Request a ride and trigger matching |
| `GET` | `/rides/:id` | Get ride status |
| `POST` | `/drivers/location` | Update a driver's location |
| `PATCH` | `/drivers/:id/status` | Set a driver online or offline |

### Request a ride

```http
POST /api/rides
Content-Type: application/json
```

```json
{
  "riderId": "rider_123",
  "pickup": { "lat": 18.5204, "lng": 73.8567 },
  "drop": { "lat": 18.5590, "lng": 73.7868 }
}
```

**Response**

```json
{
  "rideId": "ride_abc123",
  "status": "matched",
  "driverId": "driver_456"
}
```

## Real-time events

Socket.IO events used for live tracking:

| Event | Direction | Description |
|---|---|---|
| `driver:location` | Driver to server | Driver position update |
| `ride:matched` | Server to rider | A driver has been assigned |
| `ride:assigned` | Server to driver | A new ride has been assigned |
| `ride:location` | Server to rider | Live driver position during the ride |
| `ride:status` | Server to both | Status changes |

## Project structure

```
uber-ride-dispatch-engine/
|-- src/
|   |-- config/              # MongoDB, Redis, Socket.IO setup
|   |-- modules/
|   |   |-- drivers/         # Driver model, routes, controller, service
|   |   |-- riders/          # Rider model, routes, controller
|   |   |-- rides/           # Ride model, routes, controller, service
|   |-- dispatch/
|   |   |-- candidate.service.js    # Nearby driver search (Redis GEO)
|   |   |-- matching.service.js     # Ranking candidates
|   |   |-- assignment.service.js   # Runs the atomic claim
|   |   |-- assignment.lua          # Atomic driver-claim script
|   |   |-- dispatch.engine.js      # Orchestrates the flow
|   |-- realtime/            # Socket.IO handlers (driver, rider, ride)
|   |-- simulators/          # Driver and rider simulators, location generator
|   |-- middleware/          # Auth and error handling
|   |-- utils/               # Geo and distance helpers
|   |-- app.js
|   |-- server.js
|-- scripts/                 # seed-drivers.js, simulate-rides.js
|-- tests/                   # matching, assignment, concurrency tests
|-- load-tests/              # ride-dispatch.js
|-- dashboard/               # Optional React frontend
|-- docker-compose.yml
|-- Dockerfile
|-- .env.example
|-- package.json
|-- README.md
```

## Testing

```bash
npm test
```

| Test file | What it covers |
|---|---|
| `matching.test.js` | Candidate selection and ranking |
| `assignment.test.js` | Atomic claim behavior |
| `concurrency.test.js` | Many simultaneous requests competing for the same drivers, asserting no driver is assigned twice |

## Load testing

```bash
# add the exact command you use, for example:
node load-tests/ride-dispatch.js
```

| Scenario | Setup | Result |
|---|---|---|
| Match latency | 10,000+ simulated drivers in Redis | <100ms p95 |
| Concurrent requests | 5,000 concurrent ride requests | 0 double allocations |

> All numbers come from simulated drivers and riders, not real traffic.

## Limitations and future work

**Current limitations**

- Load tests use simulated data, so results reflect the simulation setup.
- Matching ranks by distance only.

**Possible improvements**

- Ranking by ETA and driver rating instead of straight-line distance
- Surge pricing based on demand density
- Ride timeout and reassignment if a driver does not accept
- Horizontal scaling with Redis Cluster

## Author

**Saharsh Khalokar**
[GitHub](https://github.com/sde-saharsh) | [LinkedIn](https://www.linkedin.com/in/saharsh-khalokar-a9a8a731a)
