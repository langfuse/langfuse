//! Bounded leftmost-first redaction scanner for `ai-gateway`.
//!
//! Runs a lazy forward+reverse DFA with prefix prefiltering and charges the
//! exact bytes searched (`Cache::search_total_len`) against an `O(N)` budget so
//! pathological leftmost-first alternations (e.g. `foo.*bar|foo`) cannot cause
//! quadratic `O(N^2)` scans. If the lazy DFA cache thrashes, falls back to a
//! step-budgeted `PikeVM`. Named `__lf_match` captures are extracted on the
//! matched window only, using a one-pass DFA or bounded backtracker when
//! available and bounded `PikeVM` otherwise.
use std::{
    ops::ControlFlow,
    panic::{RefUnwindSafe, UnwindSafe},
    sync::Arc,
};

use regex_automata::{
    Anchored, Input, MatchKind, PatternID,
    dfa::onepass,
    hybrid::dfa as hybrid_dfa,
    nfa::thompson::{self, WhichCaptures, backtrack::BoundedBacktracker, pikevm::PikeVM},
    util::{captures::Captures, pool::Pool, prefilter::Prefilter},
};
use regex_syntax::hir::Hir;

use crate::{GATEWAY_MAX_NFA_BYTES, MATCH_CAPTURE_GROUP_NAME, check_pattern, describe};

/// Lazy DFA cache size per direction (forward / reverse).
const GATEWAY_REDACT_DFA_CACHE_CAPACITY: usize = 2 * 1024 * 1024;
/// Size ceiling for the optional one-pass capture DFA used by `__lf_match` rules.
const GATEWAY_REDACT_ONEPASS_SIZE_LIMIT: usize = 1024 * 1024;
/// Linear-time scans touch each byte roughly once forward and once in reverse
/// (~2x `text.len()`). Allowing 8x `text.len()` (minimum 64 KiB) accommodates
/// dense legitimate matches while strictly bounding total DFA work to `O(N)`.
const REDACT_DFA_SCAN_FACTOR: usize = 8;
const MIN_REDACT_DFA_SCAN_BYTES: usize = 64 * 1024;
/// Linear step ceiling for `PikeVM` fallback when the lazy DFA cache thrashes.
const REDACT_PIKEVM_STEPS_PER_BYTE: usize = 128;
const MIN_REDACT_PIKEVM_STEPS: usize = 4_000_000;
/// Linear step ceilings for non-one-pass `__lf_match` capture extraction on
/// matched windows (`BoundedBacktracker` for small windows, `PikeVM` for large).
const REDACT_BACKTRACK_CAPTURE_STEPS_PER_BYTE: usize = 8192;
const MIN_REDACT_BACKTRACK_CAPTURE_STEPS: usize = 64_000_000;
const REDACT_PIKEVM_CAPTURE_STEPS_PER_BYTE: usize = 1024;
const MIN_REDACT_PIKEVM_CAPTURE_STEPS: usize = 16_000_000;

/// Outcome of [`Redactor::for_each_match`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RedactorScanStatus {
    /// Scanned the entire input within the linear work budget.
    Completed,
    /// The caller's match callback requested an early stop.
    Stopped,
    /// Scan exceeded the linear byte or `PikeVM` step budget.
    BudgetExceeded,
}

struct RedactorCache {
    fwd: hybrid_dfa::Cache,
    rev: hybrid_dfa::Cache,
    onepass: Option<(onepass::Cache, Captures)>,
    backtracker: Option<(thompson::backtrack::Cache, Captures)>,
    pikevm: Option<(thompson::pikevm::Cache, Captures)>,
}

struct RedactorInner {
    fwd_dfa: hybrid_dfa::DFA,
    rev_dfa: hybrid_dfa::DFA,
    onepass: Option<onepass::DFA>,
    backtracker: Option<BoundedBacktracker>,
    pikevm: PikeVM,
    match_groups: Vec<Option<usize>>,
    any_match_group: bool,
    nfa_states: usize,
    memory_bytes: usize,
}

type CachePoolFn = Box<dyn Fn() -> RedactorCache + Send + Sync + UnwindSafe + RefUnwindSafe>;
type CachePool = Pool<RedactorCache, CachePoolFn>;

/// Compiled multi-pattern leftmost-first redaction matcher with pooled lazy DFA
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
    /// linear work budget, invoking `on_match(pattern_id, start, end)` with
    /// UTF-8 char-boundary offsets.
    pub fn for_each_match(
        &self,
        text: &str,
        on_match: impl FnMut(PatternID, usize, usize) -> ControlFlow<()>,
    ) -> RedactorScanStatus {
        let mut cache = self.pool.get();
        let status = self.inner.for_each_match(&mut cache, text, on_match);
        // Reset a cache that cleared (e.g. after DFA thrashing) or approached
        // counter wraparound so subsequent requests start with a clean budget.
        if cache.fwd.clear_count() > 0 || cache.fwd.search_total_len() > usize::MAX / 2 {
            cache.fwd.reset(&self.inner.fwd_dfa);
        }
        if cache.rev.clear_count() > 0 || cache.rev.search_total_len() > usize::MAX / 2 {
            cache.rev.reset(&self.inner.rev_dfa);
        }
        status
    }
}

impl RedactorInner {
    fn create_cache(&self) -> RedactorCache {
        RedactorCache {
            fwd: self.fwd_dfa.create_cache(),
            rev: self.rev_dfa.create_cache(),
            onepass: None,
            backtracker: None,
            pikevm: None,
        }
    }

    fn for_each_match(
        &self,
        cache: &mut RedactorCache,
        text: &str,
        mut on_match: impl FnMut(PatternID, usize, usize) -> ControlFlow<()>,
    ) -> RedactorScanStatus {
        let bytes = text.as_bytes();
        let dfa_byte_budget = bytes
            .len()
            .saturating_mul(REDACT_DFA_SCAN_FACTOR)
            .max(MIN_REDACT_DFA_SCAN_BYTES);
        let pikevm_step_budget = bytes
            .len()
            .saturating_mul(REDACT_PIKEVM_STEPS_PER_BYTE)
            .max(MIN_REDACT_PIKEVM_STEPS);
        let backtrack_capture_budget = bytes
            .len()
            .saturating_mul(REDACT_BACKTRACK_CAPTURE_STEPS_PER_BYTE)
            .max(MIN_REDACT_BACKTRACK_CAPTURE_STEPS);
        let pikevm_capture_budget = bytes
            .len()
            .saturating_mul(REDACT_PIKEVM_CAPTURE_STEPS_PER_BYTE)
            .max(MIN_REDACT_PIKEVM_CAPTURE_STEPS);
        let mut pos = 0usize;
        let mut dfa_scanned = 0usize;
        let mut pikevm_steps = 0usize;
        let mut backtrack_capture_steps = 0usize;
        let mut pikevm_capture_steps = 0usize;
        let mut use_dfa = true;

        while pos <= bytes.len() {
            let remaining = bytes.len() - pos;
            let input = Input::new(bytes).range(pos..bytes.len());

            let found: Option<(PatternID, usize, usize)> = if use_dfa {
                let prev_fwd_len = cache.fwd.search_total_len();
                let prev_fwd_clears = cache.fwd.clear_count();
                match self.fwd_dfa.try_search_fwd(&mut cache.fwd, &input) {
                    Ok(None) => None,
                    Ok(Some(end)) => {
                        let fwd_delta = if cache.fwd.clear_count() == prev_fwd_clears {
                            cache.fwd.search_total_len().saturating_sub(prev_fwd_len)
                        } else {
                            remaining
                        };
                        dfa_scanned = dfa_scanned.saturating_add(fwd_delta);
                        if dfa_scanned > dfa_byte_budget {
                            return RedactorScanStatus::BudgetExceeded;
                        }

                        let pid = end.pattern();
                        let end_offset = end.offset();
                        let start_offset = if end_offset == pos
                            || self.fwd_dfa.get_nfa().is_always_start_anchored()
                        {
                            pos
                        } else {
                            let prev_rev_len = cache.rev.search_total_len();
                            let prev_rev_clears = cache.rev.clear_count();
                            let rev_input = input
                                .clone()
                                .span(pos..end_offset)
                                .anchored(Anchored::Pattern(pid))
                                .earliest(false);
                            match self.rev_dfa.try_search_rev(&mut cache.rev, &rev_input) {
                                Ok(Some(start_hm)) => {
                                    let rev_delta = if cache.rev.clear_count() == prev_rev_clears {
                                        cache.rev.search_total_len().saturating_sub(prev_rev_len)
                                    } else {
                                        end_offset.saturating_sub(pos)
                                    };
                                    dfa_scanned = dfa_scanned.saturating_add(rev_delta);
                                    if dfa_scanned > dfa_byte_budget {
                                        return RedactorScanStatus::BudgetExceeded;
                                    }
                                    start_hm.offset()
                                }
                                Ok(None) => return RedactorScanStatus::BudgetExceeded,
                                Err(_) => {
                                    use_dfa = false;
                                    continue;
                                }
                            }
                        };

                        match self.extract_span(
                            cache,
                            bytes,
                            pid,
                            start_offset,
                            end_offset,
                            &mut backtrack_capture_steps,
                            backtrack_capture_budget,
                            &mut pikevm_capture_steps,
                            pikevm_capture_budget,
                        ) {
                            Some((raw_start, raw_end)) => Some((pid, raw_start, raw_end)),
                            None => return RedactorScanStatus::BudgetExceeded,
                        }
                    }
                    Err(_) => {
                        use_dfa = false;
                        continue;
                    }
                }
            } else {
                let next_steps =
                    pikevm_steps.saturating_add(self.nfa_states.saturating_mul(remaining.max(1)));
                if next_steps > pikevm_step_budget {
                    return RedactorScanStatus::BudgetExceeded;
                }
                pikevm_steps = next_steps;
                let (vm_cache, vm_caps) = cache.pikevm.get_or_insert_with(|| {
                    (self.pikevm.create_cache(), self.pikevm.create_captures())
                });
                if self.any_match_group {
                    self.pikevm.captures(vm_cache, input, vm_caps);
                    vm_caps.get_match().map(|full| {
                        let pid = full.pattern();
                        let (raw_start, raw_end) = self
                            .match_groups
                            .get(pid.as_usize())
                            .copied()
                            .flatten()
                            .and_then(|group_idx| vm_caps.get_group(group_idx))
                            .map_or((full.start(), full.end()), |group| (group.start, group.end));
                        (pid, raw_start, raw_end)
                    })
                } else {
                    self.pikevm
                        .find(vm_cache, input)
                        .map(|m| (m.pattern(), m.start(), m.end()))
                }
            };

            let Some((pid, raw_start, raw_end)) = found else {
                break;
            };
            let start = text.floor_char_boundary(raw_start);
            let end = text.ceil_char_boundary(raw_end);
            if on_match(pid, start, end).is_break() {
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

    #[expect(clippy::too_many_arguments, reason = "internal capture-budget state")]
    fn extract_span(
        &self,
        cache: &mut RedactorCache,
        bytes: &[u8],
        pid: PatternID,
        start: usize,
        end: usize,
        backtrack_steps: &mut usize,
        backtrack_budget: usize,
        pikevm_steps: &mut usize,
        pikevm_budget: usize,
    ) -> Option<(usize, usize)> {
        let Some(group_idx) = self.match_groups.get(pid.as_usize()).copied().flatten() else {
            return Some((start, end));
        };
        let win = Input::new(bytes)
            .range(start..end)
            .anchored(Anchored::Pattern(pid));
        if let Some(ref op) = self.onepass {
            let (op_cache, op_caps) = cache
                .onepass
                .get_or_insert_with(|| (op.create_cache(), op.create_captures()));
            if op.try_search(op_cache, &win, op_caps).is_ok() && op_caps.is_match() {
                return Some(
                    op_caps
                        .get_group(group_idx)
                        .map_or((start, end), |group| (group.start, group.end)),
                );
            }
        }
        let win_len = end.saturating_sub(start).max(1);
        let step_cost = self.nfa_states.saturating_mul(win_len);
        if let Some(ref bt) = self.backtracker
            && win_len <= bt.max_haystack_len()
        {
            let next_bt_steps = backtrack_steps.saturating_add(step_cost);
            if next_bt_steps > backtrack_budget {
                return None;
            }
            *backtrack_steps = next_bt_steps;
            let (bt_cache, bt_caps) = cache
                .backtracker
                .get_or_insert_with(|| (bt.create_cache(), bt.create_captures()));
            if bt.try_captures(bt_cache, win.clone(), bt_caps).is_ok() && bt_caps.is_match() {
                return Some(
                    bt_caps
                        .get_group(group_idx)
                        .map_or((start, end), |group| (group.start, group.end)),
                );
            }
        }
        let next_vm_steps = pikevm_steps.saturating_add(step_cost);
        if next_vm_steps > pikevm_budget {
            return None;
        }
        *pikevm_steps = next_vm_steps;
        let (vm_cache, vm_caps) = cache
            .pikevm
            .get_or_insert_with(|| (self.pikevm.create_cache(), self.pikevm.create_captures()));
        self.pikevm.captures(vm_cache, win, vm_caps);
        Some(
            vm_caps
                .get_group(group_idx)
                .map_or((start, end), |group| (group.start, group.end)),
        )
    }
}

/// Compiles rules into a bounded multi-pattern leftmost-first [`Redactor`]
/// using the same ASCII-only translation as [`crate::validate`].
pub fn compile_redactor_set<S: AsRef<str>>(patterns: &[S]) -> Result<Redactor, String> {
    let hirs: Vec<Hir> = patterns
        .iter()
        .map(|pattern| check_pattern(pattern.as_ref()).map_err(|error| error.message))
        .collect::<Result<_, _>>()?;
    let limit = Some(GATEWAY_MAX_NFA_BYTES);

    let fwd_nfa = thompson::Compiler::new()
        .configure(
            thompson::Config::new()
                .which_captures(WhichCaptures::None)
                .nfa_size_limit(limit),
        )
        .build_many_from_hir(&hirs)
        .map_err(|error| describe(&error))?;
    let rev_nfa = thompson::Compiler::new()
        .configure(
            thompson::Config::new()
                .reverse(true)
                .which_captures(WhichCaptures::None)
                .nfa_size_limit(limit),
        )
        .build_many_from_hir(&hirs)
        .map_err(|error| describe(&error))?;

    let prefilter = Prefilter::from_hirs_prefix(MatchKind::LeftmostFirst, &hirs);
    let prefilter_bytes = prefilter.as_ref().map_or(0, Prefilter::memory_usage);
    let fwd_dfa = hybrid_dfa::Builder::new()
        .configure(
            hybrid_dfa::Config::new()
                .match_kind(MatchKind::LeftmostFirst)
                .prefilter(prefilter)
                .cache_capacity(GATEWAY_REDACT_DFA_CACHE_CAPACITY)
                .skip_cache_capacity_check(true)
                .minimum_cache_clear_count(Some(1))
                .minimum_bytes_per_state(Some(10)),
        )
        .build_from_nfa(fwd_nfa.clone())
        .map_err(|error| describe(&error))?;
    let rev_dfa = hybrid_dfa::Builder::new()
        .configure(
            hybrid_dfa::Config::new()
                .match_kind(MatchKind::All)
                .starts_for_each_pattern(true)
                .prefilter(None)
                .specialize_start_states(false)
                .cache_capacity(GATEWAY_REDACT_DFA_CACHE_CAPACITY)
                .skip_cache_capacity_check(true)
                .minimum_cache_clear_count(Some(1))
                .minimum_bytes_per_state(Some(10)),
        )
        .build_from_nfa(rev_nfa)
        .map_err(|error| describe(&error))?;

    let maybe_has_match_group = patterns
        .iter()
        .any(|pattern| pattern.as_ref().contains(MATCH_CAPTURE_GROUP_NAME));
    let (pikevm_nfa, match_groups, any_match_group) = if maybe_has_match_group {
        let cap_nfa = thompson::Compiler::new()
            .configure(
                thompson::Config::new()
                    .which_captures(WhichCaptures::All)
                    .nfa_size_limit(limit),
            )
            .build_many_from_hir(&hirs)
            .map_err(|error| describe(&error))?;
        let groups: Vec<Option<usize>> = (0..hirs.len())
            .map(|idx| {
                PatternID::new(idx)
                    .ok()
                    .and_then(|pid| cap_nfa.group_info().to_index(pid, MATCH_CAPTURE_GROUP_NAME))
            })
            .collect();
        let has_match_group = groups.iter().any(Option::is_some);
        (cap_nfa, groups, has_match_group)
    } else {
        // `PikeVM::find` requires implicit group-0 slots to report match offsets,
        // so it cannot reuse the capture-free `fwd_nfa` built for the lazy DFA.
        let implicit_nfa = thompson::Compiler::new()
            .configure(
                thompson::Config::new()
                    .which_captures(WhichCaptures::Implicit)
                    .nfa_size_limit(limit),
            )
            .build_many_from_hir(&hirs)
            .map_err(|error| describe(&error))?;
        (implicit_nfa, vec![None; hirs.len()], false)
    };

    let onepass = if any_match_group {
        onepass::DFA::builder()
            .configure(
                onepass::Config::new()
                    .starts_for_each_pattern(true)
                    .size_limit(Some(GATEWAY_REDACT_ONEPASS_SIZE_LIMIT)),
            )
            .build_from_nfa(pikevm_nfa.clone())
            .ok()
    } else {
        None
    };
    let backtracker = if any_match_group && onepass.is_none() {
        BoundedBacktracker::new_from_nfa(pikevm_nfa.clone()).ok()
    } else {
        None
    };

    let nfa_states = pikevm_nfa.states().len().max(1);
    let pikevm_nfa_bytes = pikevm_nfa.memory_usage();
    let pikevm = PikeVM::new_from_nfa(pikevm_nfa).map_err(|error| describe(&error))?;
    // `hybrid::dfa::DFA::memory_usage` omits its embedded NFA (returning 0),
    // so sum the owned NFAs and prefilter explicitly for cache eviction weight.
    let memory_bytes = fwd_dfa
        .memory_usage()
        .saturating_add(fwd_dfa.get_nfa().memory_usage())
        .saturating_add(rev_dfa.memory_usage())
        .saturating_add(rev_dfa.get_nfa().memory_usage())
        .saturating_add(prefilter_bytes)
        .saturating_add(pikevm_nfa_bytes)
        .saturating_add(onepass.as_ref().map_or(0, onepass::DFA::memory_usage));

    let inner = Arc::new(RedactorInner {
        fwd_dfa,
        rev_dfa,
        onepass,
        backtracker,
        pikevm,
        match_groups,
        any_match_group,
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
    fn pikevm_fallback_preserves_implicit_captures_for_non_group_patterns() {
        let redactor = compile_redactor_set(&[r"\bfoo\b"]).unwrap();
        let mut cache = redactor.inner.pikevm.create_cache();
        let found = redactor
            .inner
            .pikevm
            .find(&mut cache, Input::new(b"before foo after"))
            .expect("PikeVM fallback must report match offsets without __lf_match");
        assert_eq!(found.start()..found.end(), 7..10);

        let expected_min_bytes = redactor.inner.fwd_dfa.get_nfa().memory_usage()
            + redactor.inner.rev_dfa.get_nfa().memory_usage()
            + redactor.inner.pikevm.get_nfa().memory_usage();
        assert!(redactor.memory_usage() >= expected_min_bytes);
    }

    #[test]
    fn dense_non_onepass_keyword_matches_complete_within_linear_capture_budget() {
        // Shared prefixes ("foo bar" | "foo") prevent a one-pass DFA; dense
        // legitimate matches across a large input must still complete.
        let mut words: Vec<String> = (0..400).map(|i| format!("kw{i:03}extra")).collect();
        words.push("foo bar".to_owned());
        words.push("foo".to_owned());
        let pattern = format!(
            r"(?:^|[^A-Za-z0-9_])(?<__lf_match>(?:{}))(?:$|[^A-Za-z0-9_])",
            words.join("|")
        );
        let redactor = compile_redactor_set(&[pattern]).unwrap();
        assert!(redactor.inner.onepass.is_none());
        let text = "text with foo and foo bar in between. ".repeat(1500);
        let mut matches = 0usize;
        let status = redactor.for_each_match(&text, |_, _, _| {
            matches += 1;
            ControlFlow::Continue(())
        });
        assert_eq!(status, RedactorScanStatus::Completed);
        assert_eq!(matches, 3000);
    }
}
