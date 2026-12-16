# nuvori/aom-client

Reports errors, health, versions and feedback from a Laravel app to AOM. Supports PHP 8.2+ and Laravel 11, 12 and 13.

```bash
composer require nuvori/aom-client
```

Set in `.env`:

```
AOM_INSTALL_TOKEN=aom_ins_...
```

Without it the package does nothing.

## Health check

`GET /aom/health` returns `200` with `{"status":"ok"}`, or `503` with the checks that fail: database, cache, queue worker, scheduler, disk space (≥ 5 % free). Let Docker run it, so the AOM agent sees the result:

```yaml
services:
  app:
    healthcheck:
      test: ["CMD", "php", "-r", "exit(@file_get_contents('http://localhost:8000/aom/health') === false ? 1 : 0);"]
      interval: 60s
      timeout: 10s
      retries: 2
```

Use the port your app listens on inside the container.

## Failed logins

The package counts failed logins per minute and sends the counts to AOM with the health ping. It only sends the minute and the number, never usernames, email addresses, passwords or IP addresses. If AOM cannot be reached, the counts are kept for up to 60 minutes.

It counts Laravel's `Illuminate\Auth\Events\Failed` event. Apps where users sign in through an external identity provider, such as Microsoft, report no failed logins: those happen at the provider. Attempts that the app's own rate limiter blocks are not counted either.

## Feedback button

Add the include to your main layout, before `</body>`:

```blade
@include('aom::feedback')
```

Signed-in users get a feedback button at the bottom right. They click an element, the package takes a screenshot of that element, and they write a message. The app sends it to AOM with the user's name and email. The install token stays on the server.
