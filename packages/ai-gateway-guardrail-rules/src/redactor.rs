//! Bounded leftmost-first redaction scanner for `ai-gateway`.
//!
//! Wraps `regex_automata::hybrid::regex::Regex` with a pooled cache and charges
//! exact searched bytes (`Cache::search_total_len`) against an `O(N)` budget so
//! pathological leftmost-first alternations (`X.*Y|X`) cannot cause quadratic
//! scans. If the lazy DFA cache thrashes, `try_search` returns `Err` and the
//! scan fails closed immediately rather than falling back to `PikeVM`. Optional
//! `__lf_match` captures are extracted on the matched window only via `meta::Regex`.
use std::{
    ops::ControlFlow,
    panic::{RefUnwindSafe, UnwindSafe},
    sync::Arc,
};

use regex_automata::{
    Anchored, Input, MatchKind, PatternID,
    hybrid::{dfa as hybrid_dfa, regex as hybrid_regex},
    meta,
    nfa::thompson::{self, WhichCaptures},
    util::{captures::Captures, pool::Pool, prefilter::Prefilter},
};

use crate::{MATCH_CAPTURE_GROUP_NAME, check_pattern, describe, hir_has_match_group};

/// Lazy DFA cache size per direction (forward / reverse).
const GATEWAY_REDACT_DFA_CACHE_CAPACITY: usize = 2 * 1024 * 1024;
/// Linear-time scans touch each byte roughly once forward and once in reverse
/// (~2x `text.len()`). Allowing 8x `text.len()` (minimum 64 KiB) accommodates
/// dense legitimate matches while strictly bounding total DFA work to `O(N)`.
const REDACT_DFA_SCAN_FACTOR: usize = 8;
const MIN_REDACT_DFA_SCAN_BYTES: usize = 64 * 1024;
/// Linear step ceiling for `__lf_match` capture extraction on matched windows.
const REDACT_CAPTURE_STEPS_PER_BYTE: usize = 8192;
const MIN_REDACT_CAPTURE_STEPS: usize = 64_000_000;

/// Outcome of [`Redactor::for_each_match`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RedactorScanStatus {
    /// Scanned the entire input within the linear work budget.
    Completed,
    /// The caller's match callback requested an early stop.
    Stopped,
    /// Scan exceeded the linear byte/capture budget or thrashed the lazy DFA cache.
    BudgetExceeded,
}

struct RedactorCache {
    hybrid: hybrid_regex::Cache,
    caps: Option<Captures>,
}

struct RedactorInner {
    regex: hybrid_regex::Regex,
    capture: Option<(meta::Regex, usize)>,
    nfa_states: usize,
    memory_bytes: usize,
}

type CachePoolFn = Box<dyn Fn() -> RedactorCache + Send + Sync + UnwindSafe + RefUnwindSafe>;
type CachePool = Pool<RedactorCache, CachePoolFn>;

/// Compiled single-pattern leftmost-first redaction matcher with pooled lazy DFA
/// caches, bounded `O(N)` scan work, and optional `__lf_match` capture extraction.
pub struct Redactor {
    inner: Arc<RedactorInner>,
    pool: CachePool,
}

impl Redactor {
    /// Heap memory held by the compiled automata, used for cache weighting.
    #[must_use]
    pub fn memory_usage(&self) -> usize {
        self.inner.memory_bytes
    }

    /// Walks non-overlapping `LeftmostFirst` matches in `text` within a strict
    /// linear work budget, invoking `on_match(start, end)` with UTF-8
    /// char-boundary offsets.
    pub fn for_each_match(
        &self,
        text: &str,
        on_match: impl FnMut(usize, usize) -> ControlFlow<()>,
    ) -> RedactorScanStatus {
        let mut cache = self.pool.get();
        let status = self.inner.for_each_match(&mut cache, text, on_match);
        // Reset a cache that cleared (e.g. after DFA thrashing) or approached
        // counter wraparound so subsequent requests start with a clean budget.
        let needs_reset = cache.hybrid.forward().clear_count() > 0
            || cache.hybrid.reverse().clear_count() > 0
            || cache.hybrid.forward().search_total_len() > usize::MAX / 2
            || cache.hybrid.reverse().search_total_len() > usize::MAX / 2;
        if needs_reset {
            cache.hybrid.reset(&self.inner.regex);
        }
        status
    }
}

impl RedactorInner {
    fn create_cache(&self) -> RedactorCache {
        RedactorCache {
            hybrid: self.regex.create_cache(),
            caps: None,
        }
    }

    fn for_each_match(
        &self,
        cache: &mut RedactorCache,
        text: &str,
        mut on_match: impl FnMut(usize, usize) -> ControlFlow<()>,
    ) -> RedactorScanStatus {
        let bytes = text.as_bytes();
        let dfa_byte_budget = bytes
            .len()
            .saturating_mul(REDACT_DFA_SCAN_FACTOR)
            .max(MIN_REDACT_DFA_SCAN_BYTES);
        let capture_step_budget = bytes
            .len()
            .saturating_mul(REDACT_CAPTURE_STEPS_PER_BYTE)
            .max(MIN_REDACT_CAPTURE_STEPS);
        let mut pos = 0usize;
        let mut dfa_scanned = 0usize;
        let mut capture_steps = 0usize;

        while pos <= bytes.len() {
            let remaining = bytes.len() - pos;
            let input = Input::new(bytes).range(pos..bytes.len());

            let prev_fwd_len = cache.hybrid.forward().search_total_len();
            let prev_fwd_clears = cache.hybrid.forward().clear_count();
            let prev_rev_len = cache.hybrid.reverse().search_total_len();
            let prev_rev_clears = cache.hybrid.reverse().clear_count();

            let matched = match self.regex.try_search(&mut cache.hybrid, &input) {
                Ok(Some(m)) => m,
                Ok(None) => break,
                Err(_) => return RedactorScanStatus::BudgetExceeded,
            };

            let fwd_delta = if cache.hybrid.forward().clear_count() == prev_fwd_clears {
                cache
                    .hybrid
                    .forward()
                    .search_total_len()
                    .saturating_sub(prev_fwd_len)
            } else {
                remaining
            };
            let rev_delta = if cache.hybrid.reverse().clear_count() == prev_rev_clears {
                cache
                    .hybrid
                    .reverse()
                    .search_total_len()
                    .saturating_sub(prev_rev_len)
            } else {
                matched.end().saturating_sub(pos)
            };
            dfa_scanned = dfa_scanned
                .saturating_add(fwd_delta)
                .saturating_add(rev_delta);
            if dfa_scanned > dfa_byte_budget {
                return RedactorScanStatus::BudgetExceeded;
            }

            let (raw_start, raw_end) = if let Some((ref cap_re, group_idx)) = self.capture {
                let win_len = matched.end().saturating_sub(matched.start()).max(1);
                capture_steps =
                    capture_steps.saturating_add(self.nfa_states.saturating_mul(win_len));
                if capture_steps > capture_step_budget {
                    return RedactorScanStatus::BudgetExceeded;
                }
                let caps = cache.caps.get_or_insert_with(|| cap_re.create_captures());
                let win = Input::new(bytes)
                    .range(matched.start()..matched.end())
                    .anchored(Anchored::Yes);
                cap_re.captures(win, caps);
                caps.get_group(group_idx)
                    .map_or((matched.start(), matched.end()), |g| (g.start, g.end))
            } else {
                (matched.start(), matched.end())
            };

            let start = text.floor_char_boundary(raw_start);
            let end = text.ceil_char_boundary(raw_end);
            if on_match(start, end).is_break() {
                return RedactorScanStatus::Stopped;
            }
            if raw_end > pos {
                pos = raw_end;
            } else if pos < bytes.len() {
                pos = text.ceil_char_boundary(pos.saturating_add(1));
            } else {
                break;
            }
        }

        RedactorScanStatus::Completed
    }
}

/// Compiles one rule into a bounded leftmost-first [`Redactor`] using the same
/// ASCII-only translation as [`crate::validate`].
pub fn compile_redactor(pattern: &str) -> Result<Redactor, String> {
    let hir = check_pattern(pattern).map_err(|error| error.message)?;

    let fwd_nfa = thompson::Compiler::new()
        .configure(
            thompson::Config::new()
                .which_captures(WhichCaptures::None)
                .nfa_size_limit(None),
        )
        .build_from_hir(&hir)
        .map_err(|error| describe(&error))?;
    let rev_nfa = thompson::Compiler::new()
        .configure(
            thompson::Config::new()
                .reverse(true)
                .which_captures(WhichCaptures::None)
                .nfa_size_limit(None),
        )
        .build_from_hir(&hir)
        .map_err(|error| describe(&error))?;

    let prefilter = Prefilter::from_hir_prefix(MatchKind::LeftmostFirst, &hir);
    let prefilter_bytes = prefilter.as_ref().map_or(0, Prefilter::memory_usage);
    let dfa_base = hybrid_dfa::Config::new()
        .cache_capacity(GATEWAY_REDACT_DFA_CACHE_CAPACITY)
        .skip_cache_capacity_check(true)
        .minimum_cache_clear_count(Some(1))
        .minimum_bytes_per_state(Some(10));
    let fwd_dfa = hybrid_dfa::Builder::new()
        .configure(
            dfa_base
                .clone()
                .match_kind(MatchKind::LeftmostFirst)
                .prefilter(prefilter),
        )
        .build_from_nfa(fwd_nfa)
        .map_err(|error| describe(&error))?;
    let rev_dfa = hybrid_dfa::Builder::new()
        .configure(
            dfa_base
                .match_kind(MatchKind::All)
                .prefilter(None)
                .specialize_start_states(false),
        )
        .build_from_nfa(rev_nfa)
        .map_err(|error| describe(&error))?;
    let regex = hybrid_regex::Builder::new().build_from_dfas(fwd_dfa, rev_dfa);

    let capture = if hir_has_match_group(&hir) {
        let cap_re = meta::Builder::new()
            .configure(
                meta::Config::new()
                    .match_kind(MatchKind::LeftmostFirst)
                    .utf8_empty(false)
                    .which_captures(WhichCaptures::All)
                    .nfa_size_limit(None),
            )
            .build_from_hir(&hir)
            .map_err(|error| describe(&error))?;
        cap_re
            .group_info()
            .to_index(PatternID::ZERO, MATCH_CAPTURE_GROUP_NAME)
            .map(|group_idx| (cap_re, group_idx))
    } else {
        None
    };

    let nfa_states = regex.forward().get_nfa().states().len().max(1);
    // `hybrid::dfa::DFA::memory_usage` omits its embedded NFA (returning 0),
    // so sum the owned NFAs, prefilter, and optional capture regex explicitly.
    let memory_bytes = regex
        .forward()
        .get_nfa()
        .memory_usage()
        .saturating_add(regex.reverse().get_nfa().memory_usage())
        .saturating_add(prefilter_bytes)
        .saturating_add(capture.as_ref().map_or(0, |(re, _)| re.memory_usage()));

    let inner = Arc::new(RedactorInner {
        regex,
        capture,
        nfa_states,
        memory_bytes,
    });
    let pool_inner = Arc::clone(&inner);
    let pool = Pool::new(Box::new(move || pool_inner.create_cache()) as CachePoolFn);
    Ok(Redactor { inner, pool })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_weight_accounts_for_owned_nfas_and_dense_keyword_captures_complete() {
        let simple = compile_redactor(r"\bfoo\b").unwrap();
        let min_bytes = simple.inner.regex.forward().get_nfa().memory_usage()
            + simple.inner.regex.reverse().get_nfa().memory_usage();
        assert!(simple.memory_usage() >= min_bytes);

        let mut words: Vec<String> = (0..400).map(|i| format!("kw{i:03}extra")).collect();
        words.push("foo bar".to_owned());
        words.push("foo".to_owned());
        let pattern = format!(
            r"(?:^|[^A-Za-z0-9_])(?<__lf_match>(?:{}))(?:$|[^A-Za-z0-9_])",
            words.join("|")
        );
        let redactor = compile_redactor(&pattern).unwrap();
        let text = "text with foo and foo bar in between. ".repeat(1500);
        let mut matches = 0usize;
        let status = redactor.for_each_match(&text, |_, _| {
            matches += 1;
            ControlFlow::Continue(())
        });
        assert_eq!(status, RedactorScanStatus::Completed);
        assert_eq!(matches, 3000);
    }
}
