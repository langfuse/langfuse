//! Restores total counters that expired while their limit was idle, from the spend
//! Web reads from what Langfuse recorded. Requests that miss the same counter at
//! once share one restore, so an idle limit coming back costs Web one call. A
//! restore runs on its own task, so it still sets the counter when the requests
//! waiting for it give up first.
use std::{
    collections::HashMap,
    future::Future,
    sync::{Arc, Mutex, PoisonError},
};

use futures_util::future::{BoxFuture, FutureExt, Shared};

use super::{
    store::{Counter, RedisCounters},
    window::TOTAL_IDLE_EXPIRY_SECONDS,
};
use crate::{
    redis_store::Unavailable,
    resolution::{ApiFormat, ControlPlaneClient, SpendLimit},
};

/// Who asks Web for a limit's recorded spend: the request's gateway key, so Web
/// answers only for limits that apply to it.
pub(super) struct RestoreCaller<'a> {
    pub control_plane: Option<&'a Arc<ControlPlaneClient>>,
    pub gateway_key: &'a str,
    pub api_format: ApiFormat,
    pub request_id: &'a str,
}

/// One running restore. `None` once it failed; its waiters fail with it.
type Flight = Shared<BoxFuture<'static, Option<f64>>>;

#[derive(Default)]
pub(super) struct Restores {
    in_flight: Mutex<HashMap<String, Flight>>,
}

impl Restores {
    /// Sets the limit's expired counter to the spend Web recorded, unless another
    /// request set it first, and returns the counter's value.
    pub(super) async fn restore(
        self: &Arc<Self>,
        store: &Arc<RedisCounters>,
        caller: &RestoreCaller<'_>,
        limit: &SpendLimit,
        counter: &Counter,
    ) -> Result<f64, Unavailable> {
        let control_plane = caller.control_plane.ok_or(Unavailable)?;
        let restore = || {
            let store = Arc::clone(store);
            let control_plane = Arc::clone(control_plane);
            let gateway_key = caller.gateway_key.to_owned();
            let api_format = caller.api_format;
            let request_id = caller.request_id.to_owned();
            let limit_id = limit.id.clone();
            let counting_started_at = limit.counting_started_at;
            let key = counter.key.clone();
            async move {
                let spent = control_plane
                    .spend_limit_usage(
                        &gateway_key,
                        api_format,
                        &limit_id,
                        counting_started_at,
                        &request_id,
                    )
                    .await
                    .inspect_err(|error| {
                        tracing::warn!(%error, limit_id, "spend counter restore failed");
                    })
                    .ok()?;
                store
                    .restore(&key, spent, TOTAL_IDLE_EXPIRY_SECONDS)
                    .await
                    .ok()
            }
        };
        self.join(&counter.key, restore).await.ok_or(Unavailable)
    }

    /// The restore of `key` already running, or else `restore` started on its own task.
    /// The task drops its entry when it finishes, so waiters that give up never leave
    /// one behind, and a later miss restores again.
    fn join<Fut>(self: &Arc<Self>, key: &str, restore: impl FnOnce() -> Fut) -> Flight
    where
        Fut: Future<Output = Option<f64>> + Send + 'static,
    {
        let mut in_flight = self
            .in_flight
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        in_flight
            .entry(key.to_owned())
            .or_insert_with(|| {
                let restores = Arc::clone(self);
                let key = key.to_owned();
                let restore = restore();
                // Holding the lock here makes the task's removal wait for this insert.
                let task = tokio::spawn(async move {
                    let value = restore.await;
                    restores
                        .in_flight
                        .lock()
                        .unwrap_or_else(PoisonError::into_inner)
                        .remove(&key);
                    value
                });
                async move { task.await.ok().flatten() }.boxed().shared()
            })
            .clone()
    }
}

#[cfg(test)]
mod tests {
    use std::{
        sync::atomic::{AtomicUsize, Ordering},
        time::Duration,
    };

    use super::*;

    const KEY: &str = "gateway-spend:{org}:limit:1:0";

    #[tokio::test(start_paused = true)]
    async fn misses_of_one_counter_share_one_restore_even_when_waiters_give_up() {
        let restores = Arc::new(Restores::default());
        let calls = Arc::new(AtomicUsize::new(0));
        let restore = || {
            let calls = Arc::clone(&calls);
            async move {
                calls.fetch_add(1, Ordering::Relaxed);
                tokio::time::sleep(Duration::from_millis(10)).await;
                Some(42.0)
            }
        };

        drop(restores.join(KEY, restore));
        let values =
            futures_util::future::join_all((0..5).map(|_| restores.join(KEY, restore))).await;

        assert_eq!(values, vec![Some(42.0); 5]);
        assert_eq!(calls.load(Ordering::Relaxed), 1);
        tokio::task::yield_now().await;
        assert!(restores.in_flight.lock().unwrap().is_empty());

        restores.join(KEY, restore).await;
        assert_eq!(
            calls.load(Ordering::Relaxed),
            2,
            "a later miss restores again"
        );
    }
}
