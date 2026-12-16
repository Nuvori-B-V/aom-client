<?php

namespace Nuvori\AomClient\Tests;

use ArrayObject;
use Illuminate\Auth\Events\Failed;
use Illuminate\Auth\GenericUser;
use Illuminate\Cache\Events\KeyWritten;
use Illuminate\Cache\Events\RetrievingManyKeys;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Sleep;
use Nuvori\AomClient\FailedLogins;
use Nuvori\AomClient\HealthCheck;
use RuntimeException;

class FailedLoginsTest extends TestCase
{
    private int $status = 202;

    protected function defineEnvironment($app): void
    {
        parent::defineEnvironment($app);

        $app['config']->set('database.default', 'testing');
    }

    protected function setUp(): void
    {
        parent::setUp();

        config(['aom.install_token' => 'aom_ins_secret']);
        Http::fake(fn () => $this->status === 0 ? throw new ConnectionException('AOM is down') : Http::response([], $this->status));
        date_default_timezone_set('Europe/Amsterdam');
        $this->travelTo('2026-12-16 10:41:20');
    }

    protected function tearDown(): void
    {
        date_default_timezone_set('UTC');

        parent::tearDown();
    }

    public function test_failed_logins_in_a_minute_are_counted_and_sent_with_the_health_ping(): void
    {
        $this->failLogins(12);
        $this->travel(1)->minutes();

        $this->assertSame([['minute' => '2026-12-16T09:41:00Z', 'count' => 12]], $this->send());
        Http::assertSent(fn (Request $request) => $request->url() === 'https://aom.nuvori.nl/api/v1/health');
    }

    public function test_a_wrong_password_counts_and_a_successful_login_does_not(): void
    {
        config(['auth.providers.users' => ['driver' => 'database', 'table' => 'users']]);
        Schema::create('users', function (Blueprint $table) {
            $table->id();
            $table->string('email');
            $table->string('password');
            $table->rememberToken();
        });
        DB::table('users')->insert(['email' => 'jan@example.com', 'password' => bcrypt('correct')]);

        $this->assertFalse(Auth::attempt(['email' => 'jan@example.com', 'password' => 'wrong']));
        $this->assertFalse(Auth::attempt(['email' => 'nobody@example.com', 'password' => 'wrong']));
        $this->assertTrue(Auth::attempt(['email' => 'jan@example.com', 'password' => 'correct']));
        $this->travel(1)->minutes();

        $this->assertSame([['minute' => '2026-12-16T09:41:00Z', 'count' => 2]], $this->send());
    }

    public function test_every_minute_gets_its_own_count(): void
    {
        $this->failLogins(3);
        $this->travel(1)->minutes();
        $this->failLogins(5);
        $this->travel(2)->minutes();

        $this->assertSame([
            ['minute' => '2026-12-16T09:41:00Z', 'count' => 3],
            ['minute' => '2026-12-16T09:42:00Z', 'count' => 5],
        ], $this->send());
    }

    public function test_the_current_minute_waits_until_it_is_closed(): void
    {
        $this->failLogins(2);
        $this->assertSame([], $this->send());

        $this->failLogins(1);
        $this->travelTo('2026-12-16 10:42:00');
        $this->failLogins(4);
        $this->assertSame([['minute' => '2026-12-16T09:41:00Z', 'count' => 3]], $this->send());

        $this->travel(1)->minutes();
        $this->assertSame([['minute' => '2026-12-16T09:42:00Z', 'count' => 4]], $this->send());
        $this->assertSame([], $this->send());
    }

    public function test_minutes_of_a_failed_post_are_sent_again_with_the_same_count(): void
    {
        $first = ['minute' => '2026-12-16T09:41:00Z', 'count' => 3];
        $second = ['minute' => '2026-12-16T09:42:00Z', 'count' => 1];

        $this->failLogins(3);
        $this->travel(1)->minutes();
        $this->status = 500;
        $this->assertSame([$first], $this->send());

        $this->failLogins(1);
        $this->travel(1)->minutes();
        $this->status = 0;
        app(HealthCheck::class)->send();

        $this->status = 202;
        $this->assertSame([$first, $second], $this->send());
        $this->assertSame([], $this->send());
    }

    public function test_minutes_are_kept_for_at_most_60_minutes(): void
    {
        $this->status = 503;

        foreach (range(1, 65) as $ignored) {
            $this->failLogins(1);
            $this->travel(1)->minutes();
            $this->send();
        }

        $this->status = 202;
        $minutes = array_column($this->send(), 'minute');

        $this->assertCount(60, $minutes);
        $this->assertSame('2026-12-16T09:46:00Z', $minutes[0]);
        $this->assertSame('2026-12-16T10:45:00Z', $minutes[59]);
    }

    public function test_a_login_added_to_a_sent_minute_sends_the_new_total(): void
    {
        $this->failLogins(40);
        $this->travelTo('2026-12-16 10:42:00');
        $this->assertSame([['minute' => '2026-12-16T09:41:00Z', 'count' => 40]], $this->send());

        $this->travelTo('2026-12-16 10:41:59');
        $this->failLogins(1);
        $this->travelTo('2026-12-16 10:43:00');

        $this->assertSame([['minute' => '2026-12-16T09:41:00Z', 'count' => 41]], $this->send());
        $this->assertSame([], $this->send());
    }

    public function test_a_login_during_the_post_is_not_lost(): void
    {
        $this->failLogins(3);
        $this->travel(1)->minutes();
        $minutes = app(FailedLogins::class)->closedMinutes();

        $this->travel(-1)->minutes();
        $this->failLogins(1);
        $this->travel(1)->minutes();
        app(FailedLogins::class)->markSent($minutes);

        $this->assertSame([['minute' => '2026-12-16T09:41:00Z', 'count' => 4]], $this->send());
    }

    public function test_at_most_60_minutes_are_sent_when_the_minute_changes_while_reading(): void
    {
        foreach (range(1, 61) as $ignored) {
            $this->failLogins(1);
            $this->travel(1)->minutes();
        }

        $this->travel(-1)->minutes();
        Event::listen(RetrievingManyKeys::class, fn () => $this->travel(1)->minutes());

        $this->assertCount(60, $this->send());
    }

    public function test_a_failed_login_does_not_wait_for_a_lock(): void
    {
        $lock = Cache::lock('aom:failed-logins:lock', 5);
        $this->assertTrue($lock->get());
        Sleep::fake();

        $this->failLogins(2);
        $this->travel(1)->minutes();

        Sleep::assertNeverSlept();
        $this->assertSame([['minute' => '2026-12-16T09:41:00Z', 'count' => 2]], $this->send());
    }

    public function test_the_file_cache_counts_too(): void
    {
        $path = sys_get_temp_dir().'/aom-failed-logins-'.uniqid();
        config(['cache.default' => 'file', 'cache.stores.file' => ['driver' => 'file', 'path' => $path]]);

        try {
            $this->failLogins(3);
            $this->travel(1)->minutes();

            $this->assertSame([['minute' => '2026-12-16T09:41:00Z', 'count' => 3]], $this->send());
            $this->assertSame([], $this->send());
        } finally {
            File::deleteDirectory($path);
        }
    }

    public function test_the_database_cache_counts_too(): void
    {
        Schema::create('cache', function (Blueprint $table) {
            $table->string('key')->primary();
            $table->mediumText('value');
            $table->integer('expiration');
        });
        Schema::create('cache_locks', function (Blueprint $table) {
            $table->string('key')->primary();
            $table->string('owner');
            $table->integer('expiration');
        });
        config(['cache.default' => 'database', 'cache.stores.database' => ['driver' => 'database', 'table' => 'cache', 'connection' => null]]);

        $this->failLogins(3);
        $this->travel(1)->minutes();

        $this->assertSame([['minute' => '2026-12-16T09:41:00Z', 'count' => 3]], $this->send());
        $this->assertSame([], $this->send());
    }

    public function test_without_an_install_token_nothing_is_counted_or_sent(): void
    {
        config(['aom.install_token' => null]);
        $writes = $this->recordCacheWrites();

        $this->failLogins(3);
        $this->travel(1)->minutes();
        app(HealthCheck::class)->send();

        $this->assertCount(0, $writes);
        Http::assertNothingSent();

        config(['aom.install_token' => 'aom_ins_secret']);
        $this->assertSame([], $this->send());
    }

    public function test_no_credentials_end_up_in_the_cache_or_the_payload(): void
    {
        $writes = $this->recordCacheWrites();
        $this->app['request']->server->set('REMOTE_ADDR', '203.0.113.7');

        $this->failLogins(2);
        $this->travel(1)->minutes();
        $this->send();

        $this->assertNotCount(0, $writes);
        $seen = serialize($writes->getArrayCopy()).Http::recorded()->map(fn (array $pair) => $pair[0]->body())->implode('');

        foreach (['jan', 'example.com', 'hunter2', '203.0.113.7'] as $secret) {
            $this->assertStringNotContainsString($secret, $seen);
        }
    }

    public function test_a_broken_cache_never_breaks_the_login_or_the_health_ping(): void
    {
        Cache::shouldReceive('getStore')->once()->andThrow(new RuntimeException('Cache is down'));
        Cache::shouldReceive('many')->once()->andThrow(new RuntimeException('Cache is down'));

        $this->failLogins(1);

        $this->assertSame([], $this->send());
    }

    private function failLogins(int $times): void
    {
        foreach (range(1, $times) as $ignored) {
            Event::dispatch(new Failed(
                'web',
                new GenericUser(['id' => 1, 'email' => 'jan@example.com']),
                ['email' => 'jan@example.com', 'password' => 'hunter2'],
            ));
        }
    }

    /**
     * @return list<array{minute: string, count: int}>
     */
    private function send(): array
    {
        app(HealthCheck::class)->send();

        return Http::recorded()->last()[0]['failed_logins'];
    }

    /**
     * @return ArrayObject<int, array{string, mixed}>
     */
    private function recordCacheWrites(): ArrayObject
    {
        $writes = new ArrayObject;
        Event::listen(KeyWritten::class, fn (KeyWritten $event) => $writes->append([$event->key, $event->value]));

        return $writes;
    }
}
