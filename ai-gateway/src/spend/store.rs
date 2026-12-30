//! Spend counters in Redis. Every key of one gateway key shares a hash tag, so
//! a check reads all of them in one `MGET`, in cluster mode too.
use std::sync::Arc;

use crate::redis_store::{Breaker, GatewayRedis, Unavailable};

/// When a counter, and the alert flags next to it, expire.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Expiry {
    /// At these Unix seconds, set by the first increment.
    At(i64),
    /// This many seconds after the last increment.
    Idle(i64),
}

/// One Redis key holding the USD a scope spent in one window.
#[derive(Clone, Debug)]
pub(crate) struct Counter {
    pub key: String,
    pub expiry: Expiry,
}

impl Counter {
    /// Set once the counter's threshold was reported reached in its window. Shares
    /// the counter's hash tag, so it is read in the same `MGET`. Keyed by the
    /// limit's amount and threshold, so a changed amount or higher threshold is
    /// reported again.
    pub(crate) fn alerted_flag(&self, limit_usd: f64, threshold_percent: u8) -> String {
        if threshold_percent == 100 {
            format!("{}:alerted:{limit_usd}", self.key)
        } else {
            format!("{}:alerted:{limit_usd}:{threshold_percent}", self.key)
        }
    }
}

pub(crate) struct RedisCounters {
    redis: Arc<GatewayRedis>,
    breaker: Breaker,
}

impl RedisCounters {
    pub(crate) fn new(redis: Arc<GatewayRedis>) -> Self {
        Self {
            redis,
            breaker: Breaker::new(),
        }
    }

    /// Each key's number, or `None` while it is unset. Idle-expiring counters read
    /// start their expiry over, so one cannot expire while a request admitted
    /// against it is still running and then be recreated from zero by its cost.
    pub(crate) async fn read<K: redis::ToRedisArgs>(
        &self,
        keys: impl IntoIterator<Item = K>,
        counters: impl IntoIterator<Item = &Counter>,
    ) -> Result<Vec<Option<f64>>, Unavailable> {
        let mut pipeline = redis::pipe();
        pipeline.cmd("MGET");
        for key in keys {
            pipeline.arg(key);
        }
        for Counter { key, expiry } in counters {
            if let Expiry::Idle(seconds) = *expiry {
                pipeline.cmd("EXPIRE").arg(key).arg(seconds).ignore();
            }
        }
        let (values,) = self
            .redis
            .query_pipeline(&self.breaker, "spend.read", &pipeline)
            .await?;
        Ok(values)
    }

    /// Adds `usd` to each counter and returns their new totals. An idle expiry starts
    /// over for the counter and its alert `flags`.
    pub(crate) async fn add<'a, F: IntoIterator<Item = &'a str>>(
        &self,
        counters: impl IntoIterator<Item = (&'a Counter, F)>,
        usd: f64,
    ) -> Result<Vec<f64>, Unavailable> {
        let mut pipeline = redis::pipe();
        for (Counter { key, expiry }, flags) in counters {
            pipeline.cmd("INCRBYFLOAT").arg(key).arg(usd);
            match *expiry {
                // `NX` (Redis 7) leaves an expiry already set alone; it is the same time.
                Expiry::At(unix_seconds) => {
                    pipeline
                        .cmd("EXPIREAT")
                        .arg(key)
                        .arg(unix_seconds)
                        .arg("NX")
                        .ignore();
                }
                Expiry::Idle(seconds) => {
                    for key in std::iter::once(key.as_str()).chain(flags) {
                        pipeline.cmd("EXPIRE").arg(key).arg(seconds).ignore();
                    }
                }
            }
        }
        self.redis
            .query_pipeline(&self.breaker, "spend.add", &pipeline)
            .await
    }

    /// Sets each key unless it is set, expiring like its counter, in one round trip.
    /// Returns, per key, whether it was set.
    pub(crate) async fn claim<'a>(
        &self,
        keys: impl IntoIterator<Item = (&'a str, Expiry)>,
    ) -> Result<Vec<bool>, Unavailable> {
        let mut pipeline = redis::pipe();
        for (key, expiry) in keys {
            pipeline.cmd("SET").arg(key).arg(1).arg("NX");
            match expiry {
                Expiry::At(unix_seconds) => pipeline.arg("EXAT").arg(unix_seconds),
                Expiry::Idle(seconds) => pipeline.arg("EX").arg(seconds),
            };
        }
        if pipeline.cmd_iter().next().is_none() {
            return Ok(Vec::new());
        }
        let set: Vec<Option<String>> = self
            .redis
            .query_pipeline(&self.breaker, "spend.claim", &pipeline)
            .await?;
        Ok(set.into_iter().map(|set| set.is_some()).collect())
    }

    /// Sets an idle-expiring counter to `usd` unless it is set, and returns its value.
    pub(crate) async fn restore(
        &self,
        key: &str,
        usd: f64,
        idle_seconds: i64,
    ) -> Result<f64, Unavailable> {
        let mut pipeline = redis::pipe();
        pipeline
            .cmd("SET")
            .arg(key)
            .arg(usd)
            .arg("NX")
            .arg("EX")
            .arg(idle_seconds)
            .ignore()
            .cmd("GET")
            .arg(key);
        let (value,): (f64,) = self
            .redis
            .query_pipeline(&self.breaker, "spend.restore", &pipeline)
            .await?;
        Ok(value)
    }

    /// Deletes the keys in one round trip.
    pub(crate) async fn release<'a>(
        &self,
        keys: impl IntoIterator<Item = &'a str>,
    ) -> Result<(), Unavailable> {
        let mut pipeline = redis::pipe();
        for key in keys {
            pipeline.cmd("DEL").arg(key).ignore();
        }
        if pipeline.cmd_iter().next().is_none() {
            return Ok(());
        }
        self.redis
            .query_pipeline(&self.breaker, "spend.release", &pipeline)
            .await
    }
}
