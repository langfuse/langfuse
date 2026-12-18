//! Bounded cache of compiled multi-pattern guardrail detectors (`MatchKind::All`)
//! and per-pattern `LeftmostFirst` matchers for redaction span extraction.
use std::{
    hash::{Hash, Hasher},
    ops::ControlFlow,
    sync::{Arc, LazyLock},
    time::{Duration, Instant},
};

use quick_cache::{
    Equivalent, Weighter,
    sync::{Cache, GuardResult},
};
use regex_automata::{Input, PatternID, meta, util::captures::Captures};

/// Named capture group emitted by boundary-wrapped generated patterns
/// (`containsWords`, `secretPrefixes`, compressed IPv6) so redaction replaces
/// only the matched token while user-authored custom regexes with ordinary
/// capture groups still redact their full match.
const MATCH_CAPTURE_GROUP_NAME: &str = "__lf_match";

/// Per-request wall-clock budget for local `REDACT` span iteration so
/// pathological leftmost-first alternations (`X.*Y|X`) or DFA-thrashing rules
/// fail closed instead of saturating worker threads.
pub(super) const REDACT_SCAN_TIMEOUT: Duration = Duration::from_millis(500);

/// Outcome of [`for_each_match`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ScanStatus {
    /// Scanned the entire leaf within the redaction time budget.
    Completed,
    /// Caller's match callback requested an early stop (e.g., memory budget exhausted).
    Stopped,
    /// Exceeded [`REDACT_SCAN_TIMEOUT`].
    TimedOut,
}

/// A compiled multi-pattern detection regex and, per pattern, `(group_index, pattern_index)`
/// identifying which guardrail and pattern it belongs to.
pub(super) struct Matcher {
    pub(super) regex: meta::Regex,
    pub(super) owners: Vec<(usize, usize)>,
}

/// The detection matchers for one set of guardrails, and the memory their regexes hold.
pub(super) struct Compiled {
    pub(super) matchers: Vec<Matcher>,
    bytes: u64,
}

/// A compiled single-pattern `LeftmostFirst` matcher for redaction span extraction.
pub(super) struct PatternMatcher {
    regex: meta::Regex,
    /// Index of the `__lf_match` named capture group, if present. When `None`,
    /// the regex uses `WhichCaptures::Implicit` and scans via `meta::Regex::find`.
    match_group: Option<usize>,
    bytes: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum CacheKey {
    Detect(Vec<Vec<String>>),
    Redact(String),
}

impl Hash for CacheKey {
    fn hash<H: Hasher>(&self, state: &mut H) {
        match self {
            Self::Detect(groups) => {
                0u8.hash(state);
                groups.hash(state);
            }
            Self::Redact(pattern) => {
                1u8.hash(state);
                pattern.hash(state);
            }
        }
    }
}

/// Borrowed lookup key for `CacheKey::Redact` so warm cache hits avoid cloning the pattern.
struct RedactLookup<'a>(&'a str);

impl Hash for RedactLookup<'_> {
    fn hash<H: Hasher>(&self, state: &mut H) {
        1u8.hash(state);
        self.0.hash(state);
    }
}

impl Equivalent<CacheKey> for RedactLookup<'_> {
    fn equivalent(&self, key: &CacheKey) -> bool {
        matches!(key, CacheKey::Redact(pattern) if pattern == self.0)
    }
}

#[derive(Clone)]
enum CacheEntry {
    Detect(Arc<Compiled>),
    Redact(Arc<PatternMatcher>),
}

#[derive(Clone)]
struct CompiledWeight;

impl Weighter<CacheKey, CacheEntry> for CompiledWeight {
    fn weight(&self, _: &CacheKey, entry: &CacheEntry) -> u64 {
        match entry {
            CacheEntry::Detect(compiled) => compiled.bytes,
            CacheEntry::Redact(matcher) => matcher.bytes,
        }
    }
}

/// Memory the cached regexes may hold in total; rarely used sets are evicted
/// first. Search caches, one per thread scanning a set, come on top.
const MAX_COMPILED_BYTES: u64 = 64 * 1024 * 1024;

/// Compiled detectors and per-pattern redactors sharing one bounded memory cap.
/// Every request of a key resolves the same guardrails, so they compile once
/// and the check is a scan. A set compiles without blocking lookups of other sets.
static COMPILED: LazyLock<Cache<CacheKey, CacheEntry, CompiledWeight>> =
    LazyLock::new(|| Cache::with_weighter(1024, MAX_COMPILED_BYTES, CompiledWeight));

/// Overlapping multi-pattern detector (`MatchKind::All`, no captures) across
/// all local regex guardrails so no rule can shadow an overlapping match.
pub(super) fn compiled_detector(active: &[(usize, &[String])]) -> Arc<Compiled> {
    let groups: Vec<Vec<String>> = active
        .iter()
        .map(|(_, patterns)| (*patterns).to_vec())
        .collect();
    let key = CacheKey::Detect(groups);
    // A request that finds the set being compiled elsewhere compiles its own copy
    // rather than parking its thread, which may be an async worker, until then.
    match COMPILED.get_value_or_guard(&key, Some(Duration::ZERO)) {
        GuardResult::Value(CacheEntry::Detect(compiled)) => compiled,
        GuardResult::Guard(guard) => {
            let compiled = compile_detector(&key);
            let _ = guard.insert(CacheEntry::Detect(Arc::clone(&compiled)));
            compiled
        }
        GuardResult::Value(CacheEntry::Redact(_)) | GuardResult::Timeout => compile_detector(&key),
    }
}

/// Single-pattern `LeftmostFirst` matcher for one matched `REDACT` pattern.
/// Running matched patterns independently ensures overlapping `REDACT` rules
/// cannot shadow each other and preserves single-pattern literal prefilters.
pub(super) fn compiled_pattern_redactor(pattern: &str) -> Option<Arc<PatternMatcher>> {
    if let Some(CacheEntry::Redact(matcher)) = COMPILED.get(&RedactLookup(pattern)) {
        return Some(matcher);
    }
    let key = CacheKey::Redact(pattern.to_owned());
    match COMPILED.get_value_or_guard(&key, Some(Duration::ZERO)) {
        GuardResult::Value(CacheEntry::Redact(matcher)) => Some(matcher),
        GuardResult::Guard(guard) => {
            let matcher = build_pattern_matcher(pattern).map(Arc::new)?;
            let _ = guard.insert(CacheEntry::Redact(Arc::clone(&matcher)));
            Some(matcher)
        }
        GuardResult::Value(CacheEntry::Detect(_)) | GuardResult::Timeout => {
            build_pattern_matcher(pattern).map(Arc::new)
        }
    }
}

fn compile_detector(key: &CacheKey) -> Arc<Compiled> {
    let CacheKey::Detect(groups) = key else {
        return Arc::new(Compiled {
            matchers: Vec::new(),
            bytes: 1,
        });
    };
    let owned_patterns = |owners: &[usize]| -> Vec<(usize, usize, &String)> {
        owners
            .iter()
            .filter_map(|owner| groups.get(*owner).map(|patterns| (*owner, patterns)))
            .flat_map(|(owner, patterns)| {
                patterns
                    .iter()
                    .enumerate()
                    .map(move |(pattern_index, pattern)| (owner, pattern_index, pattern))
            })
            .collect()
    };
    let all: Vec<usize> = (0..groups.len()).collect();
    let matchers: Vec<Matcher> = match build_detector_matcher(&owned_patterns(&all)) {
        Some(combined) => vec![combined],
        None => all
            .iter()
            .filter_map(|owner| {
                build_detector_matcher(&owned_patterns(std::slice::from_ref(owner)))
            })
            .collect(),
    };
    let pattern_bytes: usize = groups.iter().flatten().map(String::len).sum();
    let regex_bytes: usize = matchers
        .iter()
        .map(|matcher| matcher.regex.memory_usage())
        .sum();
    // At least one, since entries weighing nothing are never evicted.
    let bytes = u64::try_from(pattern_bytes + regex_bytes)
        .unwrap_or(u64::MAX)
        .max(1);
    Arc::new(Compiled { matchers, bytes })
}

fn build_detector_matcher(patterns: &[(usize, usize, &String)]) -> Option<Matcher> {
    let raw: Vec<&str> = patterns
        .iter()
        .map(|(_, _, pattern)| pattern.as_str())
        .collect();
    let regex = ai_gateway_guardrail_rules::compile_set(&raw)
        .inspect_err(|error| tracing::warn!(%error, "guardrail patterns failed to compile"))
        .ok()?;
    Some(Matcher {
        regex,
        owners: patterns
            .iter()
            .map(|(owner, pattern_index, _)| (*owner, *pattern_index))
            .collect(),
    })
}

fn build_pattern_matcher(pattern: &str) -> Option<PatternMatcher> {
    let regex = ai_gateway_guardrail_rules::compile_captures(pattern)
        .inspect_err(|error| tracing::warn!(%error, "guardrail pattern failed to compile"))
        .ok()?;
    let match_group = regex
        .group_info()
        .to_index(PatternID::ZERO, MATCH_CAPTURE_GROUP_NAME);
    let bytes = u64::try_from(pattern.len().saturating_add(regex.memory_usage()))
        .unwrap_or(u64::MAX)
        .max(1);
    Some(PatternMatcher {
        regex,
        match_group,
        bytes,
    })
}

#[cfg(test)]
pub(super) fn pattern_matcher(pattern: &str) -> Option<PatternMatcher> {
    build_pattern_matcher(pattern)
}

/// Walks every non-overlapping `LeftmostFirst` match of `matcher` in `text`,
/// passing `(start, end)` aligned to UTF-8 char boundaries, accumulating scan
/// duration into `elapsed` and stopping early if [`REDACT_SCAN_TIMEOUT`] is
/// reached or `on_match` breaks.
///
/// Generated patterns that use the `__lf_match` named capture group to exclude
/// surrounding boundary characters (such as keyword lists, custom secret
/// prefixes, and compressed IPv6) report only that group and resume right after
/// it so adjacent tokens still match. Patterns without `__lf_match` scan via
/// `meta::Regex::find` with no `Captures` allocation.
pub(super) fn for_each_match(
    matcher: &PatternMatcher,
    caps: &mut Option<Captures>,
    text: &str,
    elapsed: &mut Duration,
    mut on_match: impl FnMut(usize, usize) -> ControlFlow<()>,
) -> ScanStatus {
    let scan_started = Instant::now();
    let mut pos = 0usize;
    while pos <= text.len() {
        let total = elapsed.saturating_add(scan_started.elapsed());
        if total >= REDACT_SCAN_TIMEOUT {
            *elapsed = total;
            return ScanStatus::TimedOut;
        }
        let input = Input::new(text.as_bytes()).range(pos..text.len());
        let (raw_start, raw_end) = if let Some(group_index) = matcher.match_group {
            let caps = caps.get_or_insert_with(|| matcher.regex.create_captures());
            matcher.regex.captures(input, caps);
            let Some(full) = caps.get_match() else {
                break;
            };
            match caps.get_group(group_index) {
                Some(group) => (group.start, group.end),
                None => (full.start(), full.end()),
            }
        } else {
            let Some(full) = matcher.regex.find(input) else {
                break;
            };
            (full.start(), full.end())
        };
        let start = text.floor_char_boundary(raw_start);
        let end = text.ceil_char_boundary(raw_end);
        if on_match(start, end).is_break() {
            *elapsed = elapsed.saturating_add(scan_started.elapsed());
            return ScanStatus::Stopped;
        }
        if raw_end > pos {
            pos = raw_end;
        } else if pos < text.len() {
            pos = text.ceil_char_boundary(pos.saturating_add(1));
        } else {
            break;
        }
    }
    *elapsed = elapsed.saturating_add(scan_started.elapsed());
    ScanStatus::Completed
}
