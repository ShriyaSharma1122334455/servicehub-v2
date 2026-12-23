// k6 load test: how many people can use the live site at once?
//
// Each virtual visitor does what a real one does, with pauses to read:
//   services → pros near a ZIP → one pro's profile → their free times
//
// The number of visitors climbs in steps. The test stops by itself when the
// site struggles (too many errors or slow answers), so it can't keep pushing a
// server that is already in trouble. It only reads: no logins, no bookings, no
// photo checks. Search is left out because its limit of 120 a minute per
// address would (rightly) block a test that comes from one computer.
//
// Options (pass with -e NAME=value):
//   BASE_URL  the site to test               (default http://lb, the local setup)
//   STEPS     visitors at each step          (default 25,50,100,200,400,800)
//   STEP_S    seconds at each step           (default 40)
//   RUN_NAME  label for the results file     (default "visitors")

import http from 'k6/http';
import exec from 'k6/execution';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://lb';
const STEPS    = (__ENV.STEPS || '25,50,100,200,400,800').split(',').map(Number);
const STEP_S   = Number(__ENV.STEP_S || 40);
const RUN_NAME = __ENV.RUN_NAME || 'visitors';
const RAMP_S   = 10;   // time to climb to the next step; not measured

// ZIPs around Newark and Jersey City, where the demo pros work.
const ZIPS = ['07102', '07103', '07104', '07105', '07106', '07302', '07304', '07305', '07306', '07307'];

// One set of numbers per step, so a slow last step can't hide in an average.
const steps = STEPS.map((visitors) => ({
  visitors,
  // When its requests finished: count and time span give requests per second.
  clock:    new Trend(`step_${visitors}_clock`),
  duration: new Trend(`step_${visitors}_duration`, true),
  failed:   new Rate(`step_${visitors}_failed`),
}));

export const options = {
  scenarios: {
    visitors: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: STEPS.flatMap((target) => [
        { duration: `${RAMP_S}s`, target },
        { duration: `${STEP_S}s`, target },
      ]),
      gracefulRampDown: '5s',
      gracefulStop: '5s',
    },
  },
  thresholds: {
    http_req_failed:   [{ threshold: 'rate<0.02', abortOnFail: true, delayAbortEval: '10s' }],
    http_req_duration: [{ threshold: 'p(95)<2000', abortOnFail: true, delayAbortEval: '10s' }],
    checks:            ['rate>0.98'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(95)', 'p(99)', 'max', 'count'],
};

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const read = () => sleep(1 + Math.random() * 2);   // 1–3 seconds on each page

// The step being measured now, or undefined while climbing to the next one.
// Goes by the visitors really active, not by the clock: k6's steps can run a
// few seconds ahead of it, which would mix two steps.
const currentStep = () => steps.find((s) => s.visitors === exec.instance.vusActive);

function get(path, name) {
  const res = http.get(`${BASE_URL}${path}`, { tags: { name }, timeout: '15s' });
  const step = currentStep();
  if (step) {
    step.clock.add(exec.instance.currentTestRunDuration / 1000);
    step.duration.add(res.timings.duration);
    step.failed.add(res.status !== 200);
  }
  return res;
}

const rows = (res) => (res.status === 200 ? res.json('data') || [] : []);

export default function visit() {
  const services = get('/api/services?limit=50', 'services');
  check(services, { 'services: 200 with rows': (r) => rows(r).length > 0 });
  read();
  const service = pick(rows(services));
  if (!service) return;

  const pros = get(`/api/providers/by-service/${service.id}?zip=${pick(ZIPS)}`, 'pros near a ZIP');
  check(pros, { 'pros near a ZIP: 200': (r) => r.status === 200 });
  read();
  const pro = pick(rows(pros));
  if (!pro) return;

  const profile = get(`/api/providers/${pro.id}`, 'pro profile');
  check(profile, { 'profile: 200': (r) => r.status === 200 });
  read();

  // Never cached: free times must be right.
  const day = new Date(Date.now() + (1 + Math.floor(Math.random() * 7)) * 86_400_000).toISOString().slice(0, 10);
  const times = get(`/api/availability/${pro.id}?date=${day}`, 'free times');
  check(times, { 'free times: 200': (r) => r.status === 200 });
  read();
}

export function handleSummary(data) {
  const values = (name) => data.metrics[name]?.values;
  const col = (text, width) => String(text).padStart(width);
  const table = steps.map((s) => {
    const d = values(`step_${s.visitors}_duration`);
    if (!d?.count) return `${col(s.visitors, 9)}   (not reached: the test stopped itself)`;
    // The time it really ran: a step can be cut short.
    const clock = values(`step_${s.visitors}_clock`);
    const seconds = clock.max - clock.min;
    return col(s.visitors, 9) + col(`${seconds.toFixed(0)} s`, 9) + col((clock.count / seconds).toFixed(1), 12) + col(`${d.med.toFixed(0)} ms`, 10)
      + col(`${d['p(95)'].toFixed(0)} ms`, 10) + col(`${d['p(99)'].toFixed(0)} ms`, 10)
      + col(`${(values(`step_${s.visitors}_failed`).rate * 100).toFixed(2)}%`, 10);
  });
  const text = [
    '',
    `── ${RUN_NAME} ── ${BASE_URL}`,
    ` visitors measured  requests/s    median       p95       p99    failed`,
    ...table,
    '',
    `total requests: ${values('http_reqs').count}, failed: ${values('http_req_failed').passes}`,
    '',
  ].join('\n');
  return {
    stdout: text,
    [`/scripts/results/${RUN_NAME}.json`]: JSON.stringify(data, null, 2),
  };
}
