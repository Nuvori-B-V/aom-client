<?php

namespace Nuvori\AomClient;

use Illuminate\Support\Facades\Cache;
use Throwable;

class FailedLogins
{
    private const COUNTS = 'aom:failed-logins';

    private const KEEP_MINUTES = 60;

    public function record(): void
    {
        if (! app(Aom::class)->isConfigured()) {
            return;
        }

        try {
            $this->locked(function () {
                // Read the clock inside the lock, so the count of a closed minute can no longer change once it is sent.
                $minute = $this->minute();
                $counts = $this->counts();
                $counts[$minute] = ($counts[$minute] ?? 0) + 1;

                $this->store($counts);
            });
        } catch (Throwable) {
        }
    }

    /**
     * @return list<array{minute: string, count: int}>
     */
    public function closedMinutes(): array
    {
        if (! app(Aom::class)->isConfigured()) {
            return [];
        }

        try {
            return $this->locked(function (): array {
                $counts = $this->counts();
                unset($counts[$this->minute()]);

                return array_map(
                    fn (string $minute, int $count): array => ['minute' => $minute, 'count' => $count],
                    array_keys($counts),
                    array_values($counts),
                );
            });
        } catch (Throwable) {
            return [];
        }
    }

    /**
     * @param  list<string>  $minutes
     */
    public function forget(array $minutes): void
    {
        if ($minutes === []) {
            return;
        }

        try {
            $this->locked(fn () => $this->store(array_diff_key($this->counts(), array_flip($minutes))));
        } catch (Throwable) {
        }
    }

    /**
     * @return array<string, int>
     */
    private function counts(): array
    {
        $oldest = $this->minute(self::KEEP_MINUTES);

        return array_filter(Cache::get(self::COUNTS, []), fn (string $minute) => $minute >= $oldest, ARRAY_FILTER_USE_KEY);
    }

    /**
     * @param  array<string, int>  $counts
     */
    private function store(array $counts): void
    {
        Cache::put(self::COUNTS, $counts, now()->addMinutes(self::KEEP_MINUTES));
    }

    private function minute(int $ago = 0): string
    {
        return now()->utc()->subMinutes($ago)->startOfMinute()->toIso8601ZuluString();
    }

    private function locked(callable $callback): mixed
    {
        return Cache::lock('aom:failed-logins:lock', 5)->block(2, $callback);
    }
}
