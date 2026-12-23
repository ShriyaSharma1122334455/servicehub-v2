# Load test results

## The live site on AWS

Run on 2026-12-23 with `visitors.js` from a laptop, over the internet, against https://dapg4srre2igy.cloudfront.net
(CloudFront → one `t4g.small`: 2 vCPU, 2 GB, running the API, PostgreSQL, Redis, the worker and the photo service).

A visitor opens the services, the pros near a ZIP, one profile and their free times, with 1–3 seconds between pages.
The live database has only about 40 pros, nearly all samples.

| Visitors at once | Requests/s | Median | p95 | p99 | Failed |
|---|---|---|---|---|---|
| **800** | **389** | 26 ms | 48 ms | 81 ms | **0** |

- **The limit wasn't found.** 800 visitors was the highest step, and answers were about as fast as with 5 visitors (p95 41 ms).
- **0 of 67,056 requests failed** over the two runs, which also covered 25, 50, 100, 200 and 400 visitors
  (p95 at most 123 ms in any step). Every answer was checked for the right status.
- **Why only 800 is in the table:** in the first run the steps drifted ahead of the script's clock (cause not found),
  so the numbers per step are mixed and the 800 step was cut short. The second run repeated the last two steps, and
  its 800 step was measured for 39 s without overlap. The script now goes by the visitors that are really active.
- **Not covered:** login, booking, search (limited to 120 a minute per address), photo checks, and page images.
  The live database is small; the runs below use 5,041 pros.

Raw output: `results/dec23-aws-visitors.json` and `results/dec23-aws-visitors-top.json`.

## December 2026: with and without Redis

Run on 2026-12-23 with `browse.js`, 200 virtual users and no pauses, for 60 s at peak after a 30 s ramp-up. Same
laptop and limits as the October runs below (1 CPU and 512 MB per API instance), with 5,041 providers and 16,241 offers.
One run each. Raw output: `results/dec23-*.json`.

| API instances | Redis | Sustained req/s | Sustained p95 | Failed |
|---|---|---|---|---|
| 1 | off | 580 | 537 ms | **0** of 58,025 |
| 1 | **on** | **1,244** | 246 ms | **0** of 116,820 |
| 3 | off | 1,025 | 527 ms | **0** of 96,825 |
| 3 | **on** | **2,705** | 202 ms | **0** of 245,925 |

- **Redis gives 2.1x the throughput with one instance and 2.6x with three,** and more than halves the p95.
- **It moves the bottleneck.** One moment sampled in each run (100% = one core): with one instance, PostgreSQL used
  320% without Redis and 14% with it. The API is then the limit, and it scales by adding instances.
- **Scaling from 1 to 3 instances:** 1.8x without Redis (the database is shared), 2.2x with it.

**Don't compare these with October's numbers.** The list of pros now also works out each pro's next free time, so an
uncached request does more work than it did then.

## October 2026: scaling and failover (before Redis)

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
