# Load test results — catalog & search API

Run on 2026-10-27 with `browse.js` (k6 1.0.0). Raw k6 output for each run is in `results/`.

## Setup

| | |
|---|---|
| Machine | Laptop, AMD Ryzen 5 5625U (6 cores / 12 threads), 32 GB RAM, Windows 11 + Docker Desktop |
| API | Production backend image (Node 24), **1 CPU and 512 MB per instance** |
| Load balancer | nginx 1.28, retries failed requests on another instance |
| Database | PostgreSQL 18, 5,005 providers, 16,028 offers (≈1,000 providers per service) |
| Load | 200 concurrent virtual users, no think time: 30 s ramp-up, **2 min at peak**, 15 s ramp-down |
| Journey | categories → services in a category → providers for a service (pages 1 and 2) → service details |

Everything ran on the same machine, including k6 itself.

## Results

"Sustained" = requests made during the 2 minutes at peak load.

| Run | Instances | Sustained req/s | Sustained p95 | Total requests | Failed |
|---|---|---|---|---|---|
| `1-instance` | 1 | **1,204.9** | 220.3 ms | 195,700 | **0** |
| `3-instances` | 3 | **1,982.4** | 252.5 ms | 323,430 | **0** |
| `failover` | 3 → 2 | 1,884.1 | 239.4 ms | 307,645 | **0** |

- **Scaling:** 3 instances served **1.65x** the throughput of 1 instance.
- **Failover:** 65 s into the run, at peak load, `api-2` was stopped with `docker stop`. Its
  graceful shutdown didn't finish within Docker's 10 s grace period, so it was force-killed
  (exit 137). nginx retried the affected requests on the remaining instances:
  **0 of 307,645 requests failed** and every check passed.

## Where the bottleneck is

CPU per container during the runs (`docker stats`, 100% = one core):

| Container | 1 instance | 3 instances |
|---|---|---|
| api (each) | 99% (at its 1-CPU limit) | 74–88% |
| postgres | 280% | **664%** |
| nginx | 32% | 56% |
| k6 | 86% | 135% |

With one instance, the API was the limit. With three, **PostgreSQL became the
bottleneck** (about 6.6 cores), so throughput didn't triple. Not profiled yet; the
likely cost is the per-service offer aggregates in `GET /api/services`. Next steps: cache the catalog
responses (they change rarely), precompute offer counts and price ranges, then
re-test.

## Issue found — fixed on 2026-12-01

During the failover run the stopped instance was force-killed (exit 137) instead of
shutting down cleanly. Two causes:

1. Docker was giving the containers only **1 s** between SIGTERM and SIGKILL. Fixed by
   setting `stop_grace_period: 15s` in `compose.yaml`.
2. The shutdown waited for nginx's keep-alive connections, which stay busy under load.
   Fixed in `src/server.js`: responses send `Connection: close` once shutdown starts,
   idle connections are closed every 250 ms, and an 8 s safety timer closes the rest.

Re-tested twice with 2 instances under load: `docker stop` now takes **~1 s**, exits
with code **0**, logs `Shutdown complete`, and **0 requests failed**. nginx was also
changed to `max_fails=3 fail_timeout=2s` so one hiccup on the healthy instance can't
leave it with no live servers.
