//! Bounded cache of compiled multi-pattern guardrail regexes for overlapping
//! detection (`MatchKind::All`) and linear-budget `LeftmostFirst` span extraction.
use std::{
    ops::ControlFlow,
    sync::{Arc, LazyLock},
    time::Duration,
};

use ai_gateway_guardrail_rules::{Redactor, RedactorScanStatus};
use quick_cache::{
    Weighter,
    sync::{Cache, GuardResult},
};
use regex_automata::{PatternID, meta};

/// A compiled overlapping detection regex set and, per pattern, the index of
/// the guardrail it belongs to.
pub(super) struct Matcher {
    pub(super) regex: meta::Regex,
    pub(super) owners: Vec<usize>,
}

/// A compiled bounded redaction matcher and, per pattern, the index of the
/// guardrail it belongs to.
pub(super) struct RedactMatcher {
    pub(super) redactor: Redactor,
    pub(super) owners: Vec<usize>,
}

/// The detection matchers for one set of guardrails, and the memory their regexes hold.
pub(super) struct Compiled {
    pub(super) matchers: Vec<Matcher>,
    bytes: u64,
}

/// The redaction matchers for one set of guardrails, and the memory their automata hold.
pub(super) struct CompiledRedactors {
    pub(super) matchers: Vec<RedactMatcher>,
    bytes: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum CompileMode {
    Detect,
    Redact,
}

/// Cache key: compilation mode plus each guardrail's patterns.
type CacheKey = (CompileMode, Vec<Vec<String>>);

#[derive(Clone)]
enum CachedEntry {
    Detect(Arc<Compiled>),
    Redact(Arc<CompiledRedactors>),
}

impl CachedEntry {
    fn bytes(&self) -> u64 {
        match self {
            Self::Detect(compiled) => compiled.bytes,
            Self::Redact(compiled) => compiled.bytes,
        }
    }
}

#[derive(Clone)]
struct CompiledWeight;

impl Weighter<CacheKey, CachedEntry> for CompiledWeight {
    fn weight(&self, _: &CacheKey, entry: &CachedEntry) -> u64 {
        entry.bytes()
    }
}

/// Memory the cached regexes may hold in total; rarely used sets are evicted
/// first. Search caches, one per thread scanning a set, come on top.
const MAX_COMPILED_BYTES: u64 = 64 * 1024 * 1024;

/// Compiled matchers, keyed by mode and guardrail patterns. Every request of a
/// key resolves the same guardrails, so they compile once and the check is a
/// scan. A set compiles without blocking lookups of other sets.
static COMPILED: LazyLock<Cache<CacheKey, CachedEntry, CompiledWeight>> =
    LazyLock::new(|| Cache::with_weighter(1024, MAX_COMPILED_BYTES, CompiledWeight));

/// Overlapping multi-pattern detector (`MatchKind::All`, no captures) across
/// all local regex guardrails so no rule can shadow an overlapping match.
pub(super) fn compiled_detector(active: &[(usize, &[String])]) -> Arc<Compiled> {
    let patterns = active
        .iter()
        .map(|(_, patterns)| (*patterns).to_vec())
        .collect();
    match lookup(&(CompileMode::Detect, patterns)) {
        CachedEntry::Detect(compiled) => compiled,
        CachedEntry::Redact(_) => compile_detect(&[]),
    }
}

/// Combined bounded `LeftmostFirst` redactor across all `REDACT` guardrails so
/// redaction runs within a strict linear work budget per matching leaf.
pub(super) fn compiled_redactor(active: &[(usize, &[String])]) -> Arc<CompiledRedactors> {
    let patterns = active
        .iter()
        .map(|(_, patterns)| (*patterns).to_vec())
        .collect();
    match lookup(&(CompileMode::Redact, patterns)) {
        CachedEntry::Redact(compiled) => compiled,
        CachedEntry::Detect(_) => compile_redact(&[]),
    }
}

fn lookup(key: &CacheKey) -> CachedEntry {
    // A request that finds the set being compiled elsewhere compiles its own copy
    // rather than parking its thread, which may be an async worker, until then.
    match COMPILED.get_value_or_guard(key, Some(Duration::ZERO)) {
        GuardResult::Value(compiled) => compiled,
        GuardResult::Guard(guard) => {
            let compiled = compile(key);
            let _ = guard.insert(compiled.clone());
            compiled
        }
        GuardResult::Timeout => compile(key),
    }
}

fn compile((mode, groups): &CacheKey) -> CachedEntry {
    match mode {
        CompileMode::Detect => CachedEntry::Detect(compile_detect(groups)),
        CompileMode::Redact => CachedEntry::Redact(compile_redact(groups)),
    }
}

fn owned_patterns<'a>(groups: &'a [Vec<String>], owners: &[usize]) -> Vec<(usize, &'a String)> {
    owners
        .iter()
        .filter_map(|owner| groups.get(*owner).map(|patterns| (*owner, patterns)))
        .flat_map(|(owner, patterns)| patterns.iter().map(move |pattern| (owner, pattern)))
        .collect()
}

fn compile_detect(groups: &[Vec<String>]) -> Arc<Compiled> {
    let all: Vec<usize> = (0..groups.len()).collect();
    let matchers: Vec<Matcher> = match build_detect_matcher(&owned_patterns(groups, &all)) {
        Some(combined) => vec![combined],
        None => all
            .iter()
            .filter_map(|owner| {
                build_detect_matcher(&owned_patterns(groups, std::slice::from_ref(owner)))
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

fn compile_redact(groups: &[Vec<String>]) -> Arc<CompiledRedactors> {
    let all: Vec<usize> = (0..groups.len()).collect();
    let matchers: Vec<RedactMatcher> = match build_redact_matcher(&owned_patterns(groups, &all)) {
        Some(combined) => vec![combined],
        None => all
            .iter()
            .filter_map(|owner| {
                build_redact_matcher(&owned_patterns(groups, std::slice::from_ref(owner)))
            })
            .collect(),
    };
    let pattern_bytes: usize = groups.iter().flatten().map(String::len).sum();
    let regex_bytes: usize = matchers
        .iter()
        .map(|matcher| matcher.redactor.memory_usage())
        .sum();
    // At least one, since entries weighing nothing are never evicted.
    let bytes = u64::try_from(pattern_bytes + regex_bytes)
        .unwrap_or(u64::MAX)
        .max(1);
    Arc::new(CompiledRedactors { matchers, bytes })
}

fn build_detect_matcher(patterns: &[(usize, &String)]) -> Option<Matcher> {
    let raw: Vec<&str> = patterns
        .iter()
        .map(|(_, pattern)| pattern.as_str())
        .collect();
    let regex = ai_gateway_guardrail_rules::compile_set(&raw)
        .inspect_err(|error| tracing::warn!(%error, "guardrail patterns failed to compile"))
        .ok()?;
    Some(Matcher {
        regex,
        owners: patterns.iter().map(|(owner, _)| *owner).collect(),
    })
}

fn build_redact_matcher(patterns: &[(usize, &String)]) -> Option<RedactMatcher> {
    let raw: Vec<&str> = patterns
        .iter()
        .map(|(_, pattern)| pattern.as_str())
        .collect();
    let redactor = ai_gateway_guardrail_rules::compile_redactor_set(&raw)
        .inspect_err(|error| tracing::warn!(%error, "guardrail patterns failed to compile"))
        .ok()?;
    Some(RedactMatcher {
        redactor,
        owners: patterns.iter().map(|(owner, _)| *owner).collect(),
    })
}

#[cfg(test)]
pub(super) fn matcher(patterns: &[(usize, &String)]) -> Option<RedactMatcher> {
    build_redact_matcher(patterns)
}

/// Walks every non-overlapping `LeftmostFirst` match of `redactor` in `text`
/// within a strict linear work budget, passing `(pattern_id, start, end)`
/// aligned to UTF-8 char boundaries.
pub(super) fn for_each_match(
    redactor: &Redactor,
    text: &str,
    on_match: impl FnMut(PatternID, usize, usize) -> ControlFlow<()>,
) -> RedactorScanStatus {
    redactor.for_each_match(text, on_match)
}
