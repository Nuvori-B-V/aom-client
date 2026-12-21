<?php

namespace Nuvori\AomClient;

use Carbon\CarbonInterface;
use Illuminate\Cache\DatabaseStore;
use Illuminate\Cache\FileStore;
use Illuminate\Database\SQLiteConnection;
use Illuminate\Support\Facades\Cache;
use Throwable;

class FailedLogins
{
    private const COUNT = 'aom:failed-logins:';

    private const SENT = 'aom:failed-logins:sent';

    private const KEEP_MINUTES = 60;

    public function record(): void
    {
        if (! app(Aom::class)->isConfigured()) {
            return;
        }

        try {
            $key = self::COUNT.$this->minute(now());
            $count = function () use ($key): void {
                Cache::add($key, 0, $this->expiresAt());
                Cache::increment($key);
            };

            // The lock is tried once and the login is not counted when it is taken, because an attack makes many logins
            // fail at once: waiting would keep PHP workers busy, and retrying would flood SQLite with lock writes.
            $this->needsLock()
                ? Cache::lock('aom:failed-logins:lock', 5)->get($count)
                : $count();
        } catch (Throwable) {
        }
    }

    /**
     * The closed minutes AOM does not have yet. A login can still be added to a minute that was already sent, for example
     * by a host whose clock runs behind. That minute is sent again with its new total, which replaces the old one in AOM.
     *
     * @return list<array{minute: string, count: int}>
     */
    public function closedMinutes(): array
    {
        if (! app(Aom::class)->isConfigured()) {
            return [];
        }

        try {
            $now = now();
            $minutes = array_map(fn (int $ago): string => $this->minute($now, $ago), range(self::KEEP_MINUTES, 1));
            $counts = Cache::many(array_map(fn (string $minute): string => self::COUNT.$minute, $minutes));
            $sent = Cache::get(self::SENT, []);
            $closed = [];

            foreach ($minutes as $minute) {
                $count = (int) ($counts[self::COUNT.$minute] ?? 0);

                if ($count > ($sent[$minute] ?? 0)) {
                    $closed[] = ['minute' => $minute, 'count' => $count];
                }
            }

            return $closed;
        } catch (Throwable) {
            return [];
        }
    }

    /**
     * @param  list<array{minute: string, count: int}>  $minutes
     */
    public function markSent(array $minutes): void
    {
        if ($minutes === []) {
            return;
        }

        try {
            $oldest = $this->minute(now(), self::KEEP_MINUTES);
            $sent = array_filter(Cache::get(self::SENT, []), fn (string $minute): bool => $minute >= $oldest, ARRAY_FILTER_USE_KEY);

            Cache::put(self::SENT, [...$sent, ...array_column($minutes, 'count', 'minute')], $this->expiresAt());
        } catch (Throwable) {
        }
    }

    /**
     * Two increments at once lose a count in the file cache, which does not lock, and in SQLite, where one of them fails.
     */
    private function needsLock(): bool
    {
        $store = Cache::getStore();

        return $store instanceof FileStore
            || ($store instanceof DatabaseStore && $store->getConnection() instanceof SQLiteConnection);
    }

    private function minute(CarbonInterface $now, int $ago = 0): string
    {
        return $now->copy()->utc()->subMinutes($ago)->startOfMinute()->toIso8601ZuluString();
    }

    /**
     * Longer than the minutes are sent, so a count never disappears before its last chance to be sent.
     */
    private function expiresAt(): CarbonInterface
    {
        return now()->addMinutes(self::KEEP_MINUTES + 5);
    }
}
