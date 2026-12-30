//! Spend limits of a key, of its owner and of its organization. Before forwarding, the counters
//! for the current windows are checked against every limit; after the
//! response, the request's cost is added to them. Requests are not reserved,
//! so concurrent requests can overshoot a limit by what they cost. A request
//! for a model Langfuse has no price for, or for a background response, which
//! answers before it has usage, is rejected before it is forwarded; a
//! response that still adds nothing is counted in `gateway.spend.uncharged`;
//! one that adds a cost is counted in `gateway.spend.usd`.
//! Web is told when a limit is reached, so it can email the people it applies
//! to.
mod alert;
mod cost;
mod restore;
mod store;
mod tasks;
mod window;

use std::{sync::Arc, time::Duration, time::SystemTime};

use chrono::{DateTime, SecondsFormat, Utc};
use serde::Deserialize;
use serde_json::{Map, Value};

pub(crate) use cost::PricingTierWithPrices;
pub(crate) use window::SpendLimitInterval;
use window::Window;

use crate::{
    capture::{InferenceFacts, RelayOutcome},
    http::BackgroundRequest,
    providers::{
        Route,
        usage::{UsageDetails, provider_usage, reports_billed_cost},
    },
    redis_store::{GatewayRedis, Unavailable},
    resolution::{
        ApiFormat, ControlPlaneClient, ModelPricing, Provider, ResolutionError,
        ResolvedRequestContext, SpendLimit, SpendLimitExceeded,
    },
};
use alert::{AlertThreshold, CountedLimit, SpendAlerts, TriggeredAlert, highest_reached_threshold};
pub(crate) use cost::UsageCostType;
use cost::{
    CalculateModelUsageCostsParams, Model, ModelWithPrices, PricingAttributes,
    calculate_model_usage_costs,
};
use restore::{RestoreCaller, Restores};
use store::RedisCounters;
use tasks::TaskTracker;

/// Backoff between attempts to add a finished request's cost while Redis is unavailable.
const COUNTER_WRITE_RETRY_DELAYS: [Duration; 3] = [
    Duration::from_millis(250),
    Duration::from_secs(1),
    Duration::from_secs(4),
];

/// What a spend limit caps. Resolve returns only the limits that apply to the
/// request, so the scope just names the subject in errors.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum SpendLimitScope {
    ApiKey,
    /// Caps the key owner's spend across all their keys in the organization.
    /// Its counter is keyed by the limit, so every key of the user adds to it.
    User,
    /// Caps the combined spend of all members of a group, so every member's
    /// keys add to the one counter of the limit.
    Group,
    /// Caps the organization's spend across all its keys, so every key adds to
    /// the one counter of the limit.
    Organization,
}

impl SpendLimitScope {
    pub(crate) fn subject(self) -> &'static str {
        match self {
            Self::ApiKey => "This API key",
            Self::User => "This key's user",
            Self::Group => "A group this user belongs to",
            Self::Organization => "This organization",
        }
    }
}

#[derive(Clone, Default)]
pub(crate) struct SpendLimits {
    counters: Option<Arc<RedisCounters>>,
    control_plane: Option<Arc<ControlPlaneClient>>,
    tasks: Arc<TaskTracker>,
    restores: Arc<Restores>,
}

/// Counter writes and limit reports still running in the background.
pub struct SpendTasks(Arc<TaskTracker>);

impl SpendTasks {
    /// Waits for them until `deadline`; any still running then are abandoned.
    pub async fn shutdown(&self, deadline: tokio::time::Instant) {
        self.0.shutdown(deadline).await;
    }
}

impl SpendLimits {
    pub(crate) fn new(
        redis: Option<Arc<GatewayRedis>>,
        control_plane: Arc<ControlPlaneClient>,
    ) -> Self {
        Self {
            counters: redis.map(|redis| Arc::new(RedisCounters::new(redis))),
            control_plane: Some(control_plane),
            tasks: Arc::default(),
            restores: Arc::default(),
        }
    }

    pub(crate) fn tasks(&self) -> SpendTasks {
        SpendTasks(Arc::clone(&self.tasks))
    }

    /// Reject a key that has spent a limit for the current window. Fails closed:
    /// a key with limits is rejected while its spend cannot be read.
    pub(crate) async fn check(
        &self,
        context: &ResolvedRequestContext,
        gateway_key: &str,
        request_id: &str,
        route: Route,
        background: BackgroundRequest,
    ) -> Result<Option<SpendRecording>, ResolutionError> {
        let limits = context.spend_limits();
        if limits.is_empty() {
            return Ok(None);
        }
        if may_run_in_background(context, route, background) {
            return Err(ResolutionError::SpendLimitBackgroundRequest);
        }
        let model = model_with_prices(context.connection().provider(), context.pricing())
            .ok_or(ResolutionError::SpendLimitUnpricedModel)?;
        let Some(store) = &self.counters else {
            tracing::warn!("key has spend limits but LANGFUSE_AI_GATEWAY_REDIS_URL is not set");
            return Err(ResolutionError::SpendLimitUnavailable);
        };
        let now = DateTime::<Utc>::from(SystemTime::now());
        let organization_id = context.attribution().organization_id().as_str();
        let caller = RestoreCaller {
            control_plane: self.control_plane.as_ref(),
            gateway_key,
            api_format: context.connection().api_format(),
            request_id,
        };
        let usage = current_usage(store, &self.restores, &caller, limits, organization_id, now)
            .await
            .map_err(|_| ResolutionError::SpendLimitUnavailable)?;
        let alerts = self
            .control_plane
            .as_ref()
            .map(|control_plane| SpendAlerts {
                control_plane: Arc::clone(control_plane),
                gateway_key: gateway_key.to_owned(),
                request_id: request_id.to_owned(),
            });
        if let Some(exceeded) = usage.iter().find(|usage| usage.is_exceeded()) {
            let unreported: Vec<TriggeredAlert> = usage
                .iter()
                .filter_map(LimitUsage::unreported_alert)
                .collect();
            if let (Some(alerts), false) = (alerts, unreported.is_empty()) {
                self.tasks
                    .spawn(alerts.report(Arc::clone(store), unreported));
            }
            return Err(ResolutionError::SpendLimitExceeded(Box::new(
                exceeded.rejection(now),
            )));
        }
        let attribution = context.attribution();
        let group_limit_ids = limits
            .iter()
            .filter(|limit| limit.scope == SpendLimitScope::Group)
            .map(|limit| limit.id.clone())
            .collect();
        Ok(Some(SpendRecording {
            store: Arc::clone(store),
            tasks: Arc::clone(&self.tasks),
            provider: context.connection().provider(),
            organization_id: organization_id.to_owned(),
            project_id: attribution.project_id().map(|id| id.as_str().to_owned()),
            user_id: attribution.user_id().map(str::to_owned),
            limits: usage.iter().map(LimitUsage::counted).collect(),
            group_limit_ids,
            model,
            alerts,
        }))
    }
}

/// Whether any target could receive a background request, given whether the
/// caller asked for one and what each target overrides or drops.
fn may_run_in_background(
    context: &ResolvedRequestContext,
    route: Route,
    requested: BackgroundRequest,
) -> bool {
    if route.api_format() != ApiFormat::OpenAiResponses {
        return false;
    }
    if requested.case_variant {
        return true;
    }
    let Some(plan) = context
        .routing_plan()
        .filter(|_| route.supports_param_edits())
    else {
        return requested.exact;
    };
    plan.targets().any(|target| {
        let Some(config) = &target.request_config else {
            return requested.exact;
        };
        if config.drop_params.iter().any(|key| key == "background") {
            return false;
        }
        config
            .override_params
            .as_ref()
            .and_then(|overrides| overrides.get("background"))
            .map_or(requested.exact, |value| {
                !matches!(value, Value::Null | Value::Bool(false))
            })
    })
}

/// What each limit's scope has spent in its current window, and which alert
/// thresholds were already reported, read in one round trip. A total counter that
/// expired while its limit was idle is restored first.
async fn current_usage<'a>(
    store: &Arc<RedisCounters>,
    restores: &Arc<Restores>,
    caller: &RestoreCaller<'_>,
    limits: &'a [SpendLimit],
    organization_id: &str,
    now: DateTime<Utc>,
) -> Result<Vec<LimitUsage<'a>>, Unavailable> {
    let windows: Vec<Window> = limits
        .iter()
        .map(|limit| Window::current(organization_id, limit, now))
        .collect();
    let threshold_keys: Vec<Vec<(u8, String)>> = limits
        .iter()
        .zip(&windows)
        .map(|(limit, window)| {
            normalized_thresholds(&limit.alert_thresholds)
                .into_iter()
                .map(|percent| {
                    let flag = window.counter.alerted_flag(limit.limit_usd, percent);
                    (percent, flag)
                })
                .collect()
        })
        .collect();
    let keys: Vec<String> = windows
        .iter()
        .map(|window| window.counter.key.clone())
        .chain(
            threshold_keys
                .iter()
                .flat_map(|entries| entries.iter().map(|(_, flag)| flag.clone())),
        )
        .collect();
    let mut values = store
        .read(keys, windows.iter().map(|window| &window.counter))
        .await?;
    let mut flags = values.split_off(windows.len()).into_iter();
    let values = futures_util::future::try_join_all(limits.iter().zip(&windows).zip(values).map(
        |((limit, window), counted)| async move {
            match counted {
                None if Window::may_have_expired(limit, now) => restores
                    .restore(store, caller, limit, &window.counter)
                    .await
                    .map(Some),
                counted => Ok(counted),
            }
        },
    ))
    .await?;
    Ok(limits
        .iter()
        .zip(windows)
        .zip(values.into_iter().zip(threshold_keys))
        .map(|((limit, window), (counted, entries))| {
            let thresholds = entries
                .into_iter()
                .map(|(percent, flag)| AlertThreshold {
                    percent,
                    flag,
                    alerted: flags.next().flatten().is_some(),
                })
                .collect();
            LimitUsage::new(limit, window, counted, thresholds)
        })
        .collect())
}

fn normalized_thresholds(thresholds: &[u8]) -> Vec<u8> {
    let mut normalized: Vec<u8> = thresholds
        .iter()
        .copied()
        .filter(|percent| (1..=100).contains(percent))
        .collect();
    normalized.sort_unstable();
    normalized.dedup();
    normalized
}

/// The model with its pricing tiers, when Langfuse has a price for the model.
fn priced_model_from_pricing(pricing: Option<&ModelPricing>) -> Option<ModelWithPrices> {
    let pricing = pricing?;
    pricing
        .tiers
        .iter()
        .any(|tier| !tier.prices.is_empty())
        .then(|| ModelWithPrices {
            model: Some(Model {
                id: pricing.model_id.clone(),
            }),
            pricing_tiers: pricing.tiers.clone(),
        })
}

fn model_with_prices(
    provider: Provider,
    pricing: Option<&ModelPricing>,
) -> Option<ModelWithPrices> {
    match priced_model_from_pricing(pricing) {
        Some(model) => Some(model),
        None if reports_billed_cost(provider) => Some(ModelWithPrices {
            model: None,
            pricing_tiers: Vec::new(),
        }),
        None => None,
    }
}

/// What a limit's scope has spent in the limit's current window.
struct LimitUsage<'a> {
    limit: &'a SpendLimit,
    window: Window,
    spent: f64,
    thresholds: Vec<AlertThreshold>,
}

impl<'a> LimitUsage<'a> {
    /// `counted` is what the gateway counted in the window. Spend from before the
    /// limit's counting start does not count.
    fn new(
        limit: &'a SpendLimit,
        window: Window,
        counted: Option<f64>,
        thresholds: Vec<AlertThreshold>,
    ) -> Self {
        Self {
            limit,
            window,
            spent: counted.unwrap_or(0.0),
            thresholds,
        }
    }

    fn is_exceeded(&self) -> bool {
        self.spent >= self.limit.limit_usd
    }

    fn unreported_alert(&self) -> Option<TriggeredAlert> {
        let highest =
            highest_reached_threshold(&self.thresholds, self.limit.limit_usd, self.spent)?;
        if highest.alerted {
            return None;
        }
        Some(TriggeredAlert {
            id: self.limit.id.clone(),
            counting_started_at: self.limit.counting_started_at,
            window_start: self.window.start.timestamp_millis(),
            expiry: self.window.counter.expiry,
            threshold_percent: highest.percent,
            alerted_flag: highest.flag.clone(),
        })
    }

    fn counted(&self) -> CountedLimit {
        CountedLimit {
            id: self.limit.id.clone(),
            counting_started_at: self.limit.counting_started_at,
            window_start: self.window.start.timestamp_millis(),
            counter: self.window.counter.clone(),
            limit_usd: self.limit.limit_usd,
            thresholds: self.thresholds.clone(),
        }
    }

    fn rejection(&self, now: DateTime<Utc>) -> SpendLimitExceeded {
        let spent = format!(
            "{} has spent ${:.2} of its ${:.2} {} budget.",
            self.limit.scope.subject(),
            self.spent,
            self.limit.limit_usd,
            self.limit.interval.as_str()
        );
        match self.window.end {
            Some(end) => SpendLimitExceeded::new(
                format!(
                    "{spent} The budget resets at {}.",
                    end.to_rfc3339_opts(SecondsFormat::Secs, true)
                ),
                u64::try_from((end - now).num_seconds().max(1)).ok(),
            ),
            None => SpendLimitExceeded::new(
                format!("{spent} An admin can raise or remove the budget."),
                None,
            ),
        }
    }
}

/// Adds an admitted request's cost to the counters it was checked against.
pub(crate) struct SpendRecording {
    store: Arc<RedisCounters>,
    tasks: Arc<TaskTracker>,
    provider: Provider,
    organization_id: String,
    project_id: Option<String>,
    /// The key's owner; absent for keys not bound to a user.
    user_id: Option<String>,
    limits: Vec<CountedLimit>,
    /// Shared group budget IDs checked on this request, stamped into generation metadata.
    group_limit_ids: Vec<String>,
    model: ModelWithPrices,
    alerts: Option<SpendAlerts>,
}

/// Result of pricing a finished spend-limited generation for telemetry.
pub(crate) struct SpendRecordOutcome {
    pub(crate) charged_cost_details: Option<UsageCostType>,
    pub(crate) uncharged_reason: Option<&'static str>,
}

impl SpendRecording {
    pub(crate) fn group_limit_ids(&self) -> &[String] {
        &self.group_limit_ids
    }
    /// Updates the charged provider and pricing to the target that served a virtual model request.
    /// Clears previous pricing when the served target has no usable price so fallback
    /// usage is never billed at an earlier target's rates.
    pub(crate) fn set_served_target(&mut self, provider: Provider, pricing: Option<&ModelPricing>) {
        self.provider = provider;
        self.model = model_with_prices(provider, pricing).unwrap_or(ModelWithPrices {
            model: None,
            pricing_tiers: Vec::new(),
        });
    }
    /// Records an abandoned intermediate routing attempt (timeout or transport
    /// error before response headers) whose upstream processing may still be billed.
    pub(crate) fn record_abandoned_attempt(&self, reason: &'static str) {
        let provider = self.provider.as_str();
        crate::observability::spend_uncharged(reason, provider);
        tracing::warn!(
            reason,
            provider,
            model_id = self.model.model.as_ref().map(|model| model.id.as_str()),
            "spend-limited routing attempt abandoned before response headers"
        );
    }
    /// Price the finished generation and add it to the counters in the background.
    /// `metadata` is the generation's metadata as ingestion stores it, so metadata
    /// pricing-tier conditions match the tier ingestion will charge. Returns the
    /// calculated cost details (none when the provider reported its own cost) and
    /// any uncharged reason recorded on the generation.
    pub(crate) fn record(
        self,
        facts: &InferenceFacts,
        metadata: &Map<String, Value>,
    ) -> SpendRecordOutcome {
        let cost = generation_cost(facts, metadata, &self.model);
        let uncharged_reason = match cost
            .as_ref()
            .and_then(|cost| cost.total)
            .filter(|total| *total > 0.0)
        {
            Some(total) => {
                self.report_charged(total);
                self.add_in_background(total);
                None
            }
            None => self.report_uncharged(facts, cost.as_ref()),
        };
        let charged_cost_details = cost
            .filter(|cost| !cost.provided && !cost.details.is_empty())
            .map(|cost| cost.details);
        SpendRecordOutcome {
            charged_cost_details,
            uncharged_reason,
        }
    }

    /// The log's request correlation fields add the organization and project, so
    /// per-user spend can be derived from logs without a user-tagged metric.
    fn report_charged(&self, cost: f64) {
        crate::observability::spend_charged(
            cost,
            &self.organization_id,
            self.project_id.as_deref(),
            self.provider.as_str(),
        );
        tracing::info!(
            cost_usd = cost,
            user_id = self.user_id.as_deref(),
            "gateway spend charged"
        );
    }

    /// A successful response that adds nothing usually means its usage is missing or
    /// named differently from the model's prices; a provider-reported zero is real.
    /// A cancelled execution without usage is reported whatever its status: the
    /// provider may still bill a request the caller hung up on. A cancelled stream
    /// on an unpriced provider-billed-cost model whose estimated tokens price to $0
    /// is reported as `unpriced_cancelled` rather than `zero_cost`; an in-stream
    /// provider failure without usage is reported as `provider_failed` rather than
    /// `no_usage`, while retained unpriced usage still reports `zero_cost`.
    fn report_uncharged(
        &self,
        facts: &InferenceFacts,
        cost: Option<&GenerationCost>,
    ) -> Option<&'static str> {
        let reason = uncharged_reason(facts, cost, &self.model, self.provider)?;
        let provider = self.provider.as_str();
        crate::observability::spend_uncharged(reason, provider);
        tracing::warn!(
            reason,
            provider,
            model_id = self.model.model.as_ref().map(|model| model.id.as_str()),
            outcome = facts.outcome.as_str(),
            provider_status = facts.inference.provider_status.as_deref(),
            "spend-limited request added no cost"
        );
        Some(reason)
    }

    fn add_in_background(self, cost: f64) {
        let tasks = Arc::clone(&self.tasks);
        let provider = self.provider.as_str();
        let spawned = tasks.spawn(async move {
            // A retry after a timeout may count the cost twice; overcounting keeps the key
            // within its limit. A cost still unwritten after the last retry is lost.
            let counters = || {
                self.limits.iter().map(|limit| {
                    let flags = limit
                        .thresholds
                        .iter()
                        .map(|threshold| threshold.flag.as_str());
                    (&limit.counter, flags)
                })
            };
            let mut added = self.store.add(counters(), cost).await;
            for delay in COUNTER_WRITE_RETRY_DELAYS {
                if added.is_ok() {
                    break;
                }
                tokio::time::sleep(delay).await;
                added = self.store.add(counters(), cost).await;
            }
            let (Ok(totals), Some(alerts)) = (added, self.alerts) else {
                return;
            };
            let triggered = self
                .limits
                .into_iter()
                .zip(totals)
                .filter_map(|(limit, total)| limit.into_unreported_alert(total))
                .collect::<Vec<_>>();
            alerts.report(self.store, triggered).await;
        });
        if !spawned {
            crate::observability::spend_uncharged("backlog", provider);
            tracing::warn!(provider, "spend counter write dropped: too many pending");
        }
    }
}

struct GenerationCost {
    details: UsageCostType,
    total: Option<f64>,
    /// The provider reported the cost, so the generation already carries it.
    provided: bool,
    /// The usage counted some units, so a zero total means they had no price.
    has_usage: bool,
}

fn uncharged_reason(
    facts: &InferenceFacts,
    cost: Option<&GenerationCost>,
    model: &ModelWithPrices,
    provider: Provider,
) -> Option<&'static str> {
    let cancelled = facts.outcome == RelayOutcome::Cancelled;
    if !cancelled
        && !facts
            .http_status
            .is_some_and(|status| (200..300).contains(&status))
    {
        return None;
    }
    match cost {
        Some(cost) if cost.provided => None,
        Some(cost)
            if cost.has_usage
                && cancelled
                && facts.usage_estimated
                && model.pricing_tiers.is_empty()
                && reports_billed_cost(provider) =>
        {
            Some("unpriced_cancelled")
        }
        Some(cost) if cost.has_usage => Some("zero_cost"),
        _ if cancelled => Some("cancelled"),
        _ if facts.inference.provider_status.as_deref() == Some("failed") => {
            Some("provider_failed")
        }
        _ => Some("no_usage"),
    }
}

/// What Langfuse will charge for the generation: the provider's own cost when it
/// reports one, else its usage priced with the model's tiers.
fn generation_cost(
    facts: &InferenceFacts,
    metadata: &Map<String, Value>,
    model: &ModelWithPrices,
) -> Option<GenerationCost> {
    let inference = &facts.inference;
    let usage = inference.usage_details.as_ref()?;
    let provider = facts.metadata.get("provider").and_then(Value::as_str);
    let usage = provider_usage(
        facts.api_format,
        provider,
        usage,
        inference.provider_metadata.as_ref(),
    );
    let usage_units = with_generic_names(
        usage
            .usage_details
            .as_ref()
            .map(UsageDetails::usage_units)
            .unwrap_or_default(),
        model,
    );
    let provided_cost_details = usage.provided_cost_details;
    let model_parameters = Value::Object(inference.model_parameters.clone());
    let metadata = Value::Object(metadata.clone());
    let costs = calculate_model_usage_costs(CalculateModelUsageCostsParams {
        model,
        usage_details: &usage_units,
        provided_cost_details: provided_cost_details.as_ref(),
        attributes: Some(&PricingAttributes {
            model_parameters: Some(&model_parameters),
            metadata: Some(&metadata),
        }),
    });
    let finite = |usd: &f64| usd.is_finite();
    Some(GenerationCost {
        total: costs.total_cost.filter(finite),
        details: costs
            .cost_details
            .into_iter()
            .filter(|(_, usd)| finite(usd))
            .collect(),
        provided: provided_cost_details.is_some(),
        has_usage: usage_units.values().any(|units| *units > 0.0),
    })
}

/// Anthropic reports `input_tokens` and `output_tokens`, but older and custom models
/// are often priced only as `input` and `output`. A name no tier prices takes its
/// generic name, so such a model is charged instead of costing nothing. Ingestion
/// prices these at zero; the generation carries the charged cost instead.
fn with_generic_names(usage: UsageCostType, model: &ModelWithPrices) -> UsageCostType {
    let priced = |usage_type: &str| {
        model
            .pricing_tiers
            .iter()
            .any(|tier| tier.prices.contains_key(usage_type))
    };
    usage
        .into_iter()
        .map(|(usage_type, units)| {
            let generic = match usage_type.as_str() {
                "input_tokens" => "input",
                "output_tokens" => "output",
                _ => return (usage_type, units),
            };
            if priced(&usage_type) || !priced(generic) {
                (usage_type, units)
            } else {
                (generic.to_owned(), units)
            }
        })
        .collect()
}

#[cfg(test)]
mod tests;
