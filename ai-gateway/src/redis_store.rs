//! Shared connection and per-caller circuit breaker for the gateway's dedicated
//! Redis (`LANGFUSE_AI_GATEWAY_REDIS_URL`), used by spend counters
//! (`gateway-spend:`), rate limits (`gateway-rl:`) and virtual MCP protocol
//! versions (`gateway-mcp-protocol:`).
use std::{
    future::Future,
    sync::atomic::{AtomicU32, AtomicU64, Ordering},
    time::Duration,
};

use redis::{
    aio::{ConnectionLike, ConnectionManager, ConnectionManagerConfig},
    cluster::ClusterClient,
    cluster_async::ClusterConnection,
};
use tokio::{sync::OnceCell, time::Instant};

use crate::config::SpendCountersConfig;

/// Bounds every Redis call, so a slow Redis fails the check instead of stalling it.
const OPERATION_TIMEOUT: Duration = Duration::from_millis(500);
/// Consecutive failed calls after which calls fail without trying Redis.
const BREAKER_THRESHOLD: u32 = 3;
/// How long calls fail without trying Redis once the breaker opens.
const BREAKER_COOLDOWN: Duration = Duration::from_secs(1);

#[derive(Debug)]
pub(crate) struct Unavailable;

#[derive(Clone)]
enum Connection {
    Single(ConnectionManager),
    Cluster(ClusterConnection),
}

impl Connection {
    async fn query_pipeline<T: redis::FromRedisValue>(
        &mut self,
        pipeline: &redis::Pipeline,
    ) -> redis::RedisResult<T> {
        match self {
            Self::Single(connection) => run_pipeline(pipeline, connection).await,
            Self::Cluster(connection) => run_pipeline(pipeline, connection).await,
        }
    }

    async fn query_cmd<T: redis::FromRedisValue>(
        &mut self,
        cmd: &redis::Cmd,
    ) -> redis::RedisResult<T> {
        match self {
            Self::Single(connection) => run_cmd(cmd, connection).await,
            Self::Cluster(connection) => run_cmd(cmd, connection).await,
        }
    }
}

async fn run_pipeline<T: redis::FromRedisValue>(
    pipeline: &redis::Pipeline,
    connection: &mut (impl ConnectionLike + Send),
) -> redis::RedisResult<T> {
    pipeline.query_async(connection).await
}

async fn run_cmd<T: redis::FromRedisValue>(
    cmd: &redis::Cmd,
    connection: &mut (impl ConnectionLike + Send),
) -> redis::RedisResult<T> {
    cmd.query_async(connection).await
}

/// Fails calls fast while Redis keeps failing, so requests do not wait on the
/// full timeout while Redis is down. Each subsystem owns its own breaker so
/// failures specific to one (such as blocked Lua scripting) cannot trip another.
pub(crate) struct Breaker {
    origin: Instant,
    consecutive_failures: AtomicU32,
    /// Milliseconds after `origin`.
    open_until: AtomicU64,
}

impl Default for Breaker {
    fn default() -> Self {
        Self::new()
    }
}

impl Breaker {
    pub(crate) fn new() -> Self {
        Self {
            origin: Instant::now(),
            consecutive_failures: AtomicU32::new(0),
            open_until: AtomicU64::new(0),
        }
    }

    fn elapsed_ms(&self) -> u64 {
        u64::try_from(self.origin.elapsed().as_millis()).unwrap_or(u64::MAX)
    }

    fn is_open(&self) -> bool {
        self.elapsed_ms() < self.open_until.load(Ordering::Relaxed)
    }

    fn record(&self, succeeded: bool) {
        if succeeded {
            self.consecutive_failures.store(0, Ordering::Relaxed);
            return;
        }
        let failures = self.consecutive_failures.fetch_add(1, Ordering::Relaxed) + 1;
        if failures >= BREAKER_THRESHOLD {
            let cooldown = u64::try_from(BREAKER_COOLDOWN.as_millis()).unwrap_or(u64::MAX);
            self.open_until.store(
                self.elapsed_ms().saturating_add(cooldown),
                Ordering::Relaxed,
            );
        }
    }
}

enum Failure {
    TimedOut,
    Redis(redis::RedisError),
}

pub(crate) struct GatewayRedis {
    config: SpendCountersConfig,
    connection: OnceCell<Connection>,
}

impl GatewayRedis {
    pub(crate) fn new(config: SpendCountersConfig) -> Self {
        Self {
            config,
            connection: OnceCell::new(),
        }
    }

    /// Connects ahead of the first request. A failed attempt is retried by the next call.
    pub(crate) async fn open_connection(&self) -> bool {
        self.connection
            .get_or_try_init(|| self.connect())
            .await
            .inspect_err(|error| tracing::warn!(%error, "gateway redis connection failed"))
            .is_ok()
    }

    async fn connect(&self) -> redis::RedisResult<Connection> {
        if self.config.cluster {
            let connection = ClusterClient::builder(self.config.nodes.iter().map(String::as_str))
                .connection_timeout(OPERATION_TIMEOUT)
                .response_timeout(OPERATION_TIMEOUT)
                .build()?
                .get_async_connection()
                .await?;
            return Ok(Connection::Cluster(connection));
        }
        let node = self.config.nodes.first().map_or("", String::as_str);
        let connection = redis::Client::open(node)?
            .get_connection_manager_with_config(
                ConnectionManagerConfig::new()
                    .set_connection_timeout(Some(OPERATION_TIMEOUT))
                    .set_response_timeout(Some(OPERATION_TIMEOUT)),
            )
            .await?;
        Ok(Connection::Single(connection))
    }

    async fn run<T, F>(
        &self,
        breaker: &Breaker,
        operation: &'static str,
        call: impl FnOnce(Connection) -> F,
    ) -> Result<T, Unavailable>
    where
        F: Future<Output = redis::RedisResult<T>>,
    {
        if breaker.is_open() {
            return Err(Unavailable);
        }
        let result = async {
            let connection = tokio::time::timeout(
                OPERATION_TIMEOUT,
                self.connection.get_or_try_init(|| self.connect()),
            )
            .await
            .map_err(|_| Failure::TimedOut)?
            .map_err(Failure::Redis)?
            .clone();
            tokio::time::timeout(OPERATION_TIMEOUT, call(connection))
                .await
                .map_err(|_| Failure::TimedOut)?
                .map_err(Failure::Redis)
        }
        .await;
        breaker.record(result.is_ok());
        result.map_err(|failure| {
            match failure {
                Failure::TimedOut => {
                    tracing::warn!(operation, "gateway redis call timed out");
                }
                Failure::Redis(error) => {
                    tracing::warn!(%error, operation, "gateway redis call failed");
                }
            }
            Unavailable
        })
    }

    pub(crate) async fn query_pipeline<T: redis::FromRedisValue>(
        &self,
        breaker: &Breaker,
        operation: &'static str,
        pipeline: &redis::Pipeline,
    ) -> Result<T, Unavailable> {
        self.run(breaker, operation, move |mut connection| async move {
            connection.query_pipeline(pipeline).await
        })
        .await
    }

    pub(crate) async fn query_cmd<T: redis::FromRedisValue>(
        &self,
        breaker: &Breaker,
        operation: &'static str,
        cmd: &redis::Cmd,
    ) -> Result<T, Unavailable> {
        self.run(breaker, operation, move |mut connection| async move {
            connection.query_cmd(cmd).await
        })
        .await
    }

    /// Executes a Lua script via `EVALSHA` (loading its SHA1 once into
    /// `sha_cache`) and falls back to `EVAL` on `NOSCRIPT` (for example after
    /// a Redis restart or on a newly contacted Cluster shard) without tripping
    /// `breaker`.
    pub(crate) async fn eval_lua<T: redis::FromRedisValue>(
        &self,
        breaker: &Breaker,
        operation: &'static str,
        script: &str,
        sha_cache: &OnceCell<String>,
        keys: &[String],
        args: &[u64],
    ) -> Result<T, Unavailable> {
        self.run(breaker, operation, move |mut connection| async move {
            let sha = if let Some(sha) = sha_cache.get() {
                sha.clone()
            } else {
                let mut load = redis::cmd("SCRIPT");
                load.arg("LOAD").arg(script);
                let loaded: String = connection.query_cmd(&load).await?;
                let _ = sha_cache.set(loaded.clone());
                loaded
            };
            let evalsha = build_script_cmd("EVALSHA", &sha, keys, args);
            match connection.query_cmd(&evalsha).await {
                Ok(value) => Ok(value),
                Err(error) if error.code() == Some("NOSCRIPT") => {
                    let eval = build_script_cmd("EVAL", script, keys, args);
                    connection.query_cmd(&eval).await
                }
                Err(error) => Err(error),
            }
        })
        .await
    }
}

fn build_script_cmd(verb: &str, script_or_sha: &str, keys: &[String], args: &[u64]) -> redis::Cmd {
    let mut cmd = redis::cmd(verb);
    cmd.arg(script_or_sha).arg(keys.len());
    for key in keys {
        cmd.arg(key);
    }
    for arg in args {
        cmd.arg(*arg);
    }
    cmd
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn breaker_fails_fast_after_repeated_failures_until_redis_answers() {
        let breaker = Breaker::new();
        for _ in 1..BREAKER_THRESHOLD {
            breaker.record(false);
        }
        assert!(!breaker.is_open());
        breaker.record(false);
        assert!(breaker.is_open());

        tokio::time::advance(BREAKER_COOLDOWN).await;
        assert!(!breaker.is_open());
        breaker.record(false);
        assert!(
            breaker.is_open(),
            "one failure after the cooldown reopens it"
        );

        tokio::time::advance(BREAKER_COOLDOWN).await;
        breaker.record(true);
        breaker.record(false);
        assert!(!breaker.is_open(), "a success starts the count again");
    }
}
