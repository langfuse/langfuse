//! Bounded cache of compiled multi-pattern guardrail detectors (`MatchKind::All`)
//! and per-pattern bounded `LeftmostFirst` matchers for redaction span extraction.
use std::{
    hash::{Hash, Hasher},
    ops::ControlFlow,
    sync::{Arc, LazyLock},
    time::Duration,
};

use ai_gateway_guardrail_rules::{Redactor, RedactorScanStatus};
use quick_cache::{
    Equivalent, Weighter,
    sync::{Cache, GuardResult},
};
use regex_automata::meta;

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

/// A compiled single-pattern bounded `LeftmostFirst` matcher for redaction span extraction.
pub(super) struct PatternMatcher {
    redactor: Redactor,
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

/// Single-pattern bounded `LeftmostFirst` matcher for one matched `REDACT` pattern.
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
    let redactor = ai_gateway_guardrail_rules::compile_redactor(pattern)
        .inspect_err(|error| tracing::warn!(%error, "guardrail pattern failed to compile"))
        .ok()?;
    let bytes = u64::try_from(pattern.len().saturating_add(redactor.memory_usage()))
        .unwrap_or(u64::MAX)
        .max(1);
    Some(PatternMatcher { redactor, bytes })
}

#[cfg(test)]
pub(super) fn pattern_matcher(pattern: &str) -> Option<PatternMatcher> {
    build_pattern_matcher(pattern)
}

/// Walks every non-overlapping `LeftmostFirst` match of `matcher` in `text`
/// within a strict linear work budget, passing `(start, end)` aligned to UTF-8
/// char boundaries.
pub(super) fn for_each_match(
    matcher: &PatternMatcher,
    text: &str,
    on_match: impl FnMut(usize, usize) -> ControlFlow<()>,
) -> RedactorScanStatus {
    matcher.redactor.for_each_match(text, on_match)
}
