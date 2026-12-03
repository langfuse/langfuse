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

use tokio::sync::OnceCell;

use super::{
    store::{Counter, RedisCounters, Unavailable},
    window::TOTAL_IDLE_EXPIRY_SECONDS,
};
use crate::resolution::{ApiFormat, ControlPlaneClient, SpendLimit};

/// Who asks Web for a limit's recorded spend: the request's gateway key, so Web
/// answers only for limits that apply to it.
pub(super) struct RestoreCaller<'a> {
    pub control_plane: Option<&'a Arc<ControlPlaneClient>>,
    pub gateway_key: &'a str,
    pub api_format: ApiFormat,
    pub request_id: &'a str,
}

#[derive(Default)]
pub(super) struct Restores {
    /// `None` once a restore failed; its waiters fail with it.
    in_flight: Mutex<HashMap<String, Arc<OnceCell<Option<f64>>>>>,
}

impl Restores {
    /// Sets the limit's expired counter to the spend Web recorded, unless another
    /// request set it first, and returns the counter's value.
    pub(super) async fn restore(
        &self,
        store: &Arc<RedisCounters>,
        caller: &RestoreCaller<'_>,
        limit: &SpendLimit,
        counter: &Counter,
    ) -> Result<f64, Unavailable> {
        let control_plane = caller.control_plane.ok_or(Unavailable)?;
        let restore = {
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
        self.share(&counter.key, || async {
            tokio::spawn(restore).await.ok().flatten()
        })
        .await
        .ok_or(Unavailable)
    }

    async fn share<F, Fut>(&self, key: &str, restore: F) -> Option<f64>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Option<f64>>,
    {
        let cell = Arc::clone(
            self.in_flight
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .entry(key.to_owned())
                .or_default(),
        );
        let value = *cell.get_or_init(restore).await;
        let mut in_flight = self
            .in_flight
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if in_flight
            .get(key)
            .is_some_and(|current| Arc::ptr_eq(current, &cell))
        {
            in_flight.remove(key);
        }
        value
    }
}

#[cfg(test)]
mod tests {
    use std::{
        sync::atomic::{AtomicUsize, Ordering},
        time::Duration,
    };

    use super::*;

    #[tokio::test(start_paused = true)]
    async fn concurrent_misses_of_one_counter_share_one_restore() {
        let restores = Restores::default();
        let calls = AtomicUsize::new(0);
        let restore = || async {
            calls.fetch_add(1, Ordering::Relaxed);
            tokio::time::sleep(Duration::from_millis(10)).await;
            Some(42.0)
        };

        let values = futures_util::future::join_all(
            (0..5).map(|_| restores.share("gateway-spend:{org}:limit:1:0", restore)),
        )
        .await;

        assert_eq!(values, vec![Some(42.0); 5]);
        assert_eq!(calls.load(Ordering::Relaxed), 1);
        assert!(restores.in_flight.lock().unwrap().is_empty());

        restores
            .share("gateway-spend:{org}:limit:1:0", restore)
            .await;
        assert_eq!(
            calls.load(Ordering::Relaxed),
            2,
            "a later miss restores again"
        );
    }
}
