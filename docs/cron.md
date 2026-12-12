# Scheduled jobs (cron)

The app has no scheduler of its own. Something outside the web service has to
call the cron endpoint over HTTPS. Until that is set up, reminders, income
accrual, month auto-close and monthly plans only happen when users open the app.

## What to call

| | |
|---|---|
| URL | `https://<app-domain>/api/cron/send-notifications` (e.g. the Railway domain in `AUTH_URL`) |
| Method | `GET` or `POST` |
| Header | `Authorization: Bearer <CRON_SECRET>` (the `CRON_SECRET` variable of the web service) |
| How often | **every hour** (recommended); at least once a day works too |
| Success | HTTP 200; HTTP 500 means at least one job failed (details in the JSON body). 401 = wrong or missing secret |

In production the endpoint refuses every call when `CRON_SECRET` is not set.

Example:

```bash
curl -fsS -X POST \
  -H "Authorization: Bearer $CRON_SECRET" \
  https://<app-domain>/api/cron/send-notifications
```

## Why hourly is safe

The endpoint runs the jobs below, in this order. Each job decides for itself
whether it has work, using the `CronJobRun` table as a ledger (one row per job
per period), so calling the endpoint more often never repeats work, and a
missed call is caught up on the next one.

| Job | Runs | Catch-up |
|---|---|---|
| `income-accrual` | every call | creates each stable income's monthly entry once (up to 12 months back) |
| `recurring-payments` | every call | gives each recurring bill its due payments and the next one, even when an earlier one was never marked paid (adds only after the latest existing payment) |
| `payment-reminders` | once per day | the day's reminders; overdue reminders are sent once per payment |
| `debt-reminders` | once per day | upcoming and overdue installments, deduped per event |
| `month-auto-close` | every call | closes every still-open month that has ended |
| `reserve-recalc` | once per month | runs on the first call of the month (the 1st, or the next call after a missed 1st) |
| `plan-generation` | once per month | same; skips users who already have this month's plan, so a late run never regenerates a plan or re-sends the digest |
| `month-close-reminders` | once per day | only inside the last days of the month |

Monthly jobs work from today's data, so only the current month is caught up: an
older missed month has nothing left to do (auto-close covers ended months).

"Day" and "month" are in the app's time zone (`APP_TIME_ZONE`, default
`Asia/Tbilisi`), not the scheduler's. An upcoming-payment reminder is tied to
its exact day, so a whole day without any call skips that day's upcoming
reminders (overdue ones still go out). Calling hourly makes that unlikely.

If a job throws (or reports a failure, e.g. the database is unreachable), its
claim for the period is released and the next call retries it. A claim left by
a crashed run is taken over after an hour.

### Single jobs

Each job can also be run alone, with the same header and the same
once-per-period rules: `/api/cron/jobs/<job>`, e.g.
`/api/cron/jobs/plan-generation`. An unknown name answers 404 with the list of
jobs. You don't need these for normal operation; the combined endpoint calls
them all.

## Setting it up on Railway

Do **not** add a cron schedule to the web service (`extracker`): Railway would
then treat the web service itself as a cron job that is expected to exit.
Use one of these instead.

### Option A: a separate cron service on Railway

1. In the project, **New → Empty Service**, name it e.g. `cron`.
2. Settings → Source: Docker image `curlimages/curl`.
3. Variables: `CRON_SECRET` = `${{extracker.CRON_SECRET}}` (reference variable),
   `APP_URL` = the web service's public `https://` domain.
4. Settings → Deploy → Custom Start Command:
   ```
   sh -c 'curl -fsS -m 300 -X POST -H "Authorization: Bearer $CRON_SECRET" "$APP_URL/api/cron/send-notifications"'
   ```
5. Settings → Cron Schedule: `0 * * * *` (hourly; Railway cron schedules are in
   UTC, which doesn't matter here because the jobs use the app's time zone).

The container runs curl and exits, which is what Railway's cron runner
expects. A failed call (non-2xx) shows as a failed run in the service's
deployments.

### Option B: an external scheduler

Any scheduler that can send an HTTPS request with a header works
(cron-job.org, EasyCron, Better Stack, a server's crontab). Configure the URL,
method `POST`, the `Authorization` header and an hourly schedule as above, and
alert on non-2xx responses if the scheduler supports it.

## Checking that it runs

- The response body lists every job with `status` (`ok`, `skipped`, `failed`),
  `period` and `count`.
- The `CronJobRun` table has one row per daily job per day and per monthly job
  per month; a row with `finishedAt` set is a completed run.
- The web service logs one `cron <job>: <status>` line per job per call.
