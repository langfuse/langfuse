use std::collections::HashMap;
use std::time::Instant;

use hdbscan_rs::{ClusterSelectionMethod, Hdbscan, HdbscanParams, Metric as ClusterMetric};
use holomap::{Holomap, Init, Metric, NeighborGraph};
use napi::bindgen_prelude::{Float32Array, Int32Array};
use napi::{Error, Result, Status};
use napi_derive::napi;
use ndarray::Array2;

#[napi(object)]
pub struct TopicClusteringSettings {
    pub minimum_count: u32,
    pub min_cluster_size: u32,
    /// Number of neighboring samples, excluding the sample itself.
    pub min_samples: u32,
    /// Lay out the 2D map on a second thread. Off where the process shares its CPU with ingestion.
    pub parallel_layouts: Option<bool>,
    /// The previous map's 2D position per row, interleaved x, y; NaN for rows new to this fit.
    /// The 2D layout continues from it instead of starting fresh, so the map stays recognisable.
    pub previous_layout: Option<Float32Array>,
}

/// Below this many rows with a previous position, the 2D layout starts fresh.
const MIN_PREVIOUS_LAYOUT_ROWS: usize = 10;
/// How strongly carried-over rows are pulled back toward their previous position. Chosen on replays of
/// daily refits: steadier than umap-learn's AlignedUMAP without its growing spread, topic purity unchanged.
const PREVIOUS_LAYOUT_ANCHOR: f64 = 0.05;

/// Below this many distinct rows the layout runs on every row instead of distinct rows only.
const MIN_DISTINCT_LAYOUT_ROWS: usize = 20;

#[napi(object)]
pub struct TopicClusteringResult {
    pub status: String,
    pub labels: Int32Array,
    /// Interleaved x, y per row.
    pub coordinates: Float32Array,
}

/// Fits topic clusters and a separate 2D display projection in memory.
/// `embeddings` holds the rows back to back, `dimensions` values each.
/// This is CPU-bound and synchronous; call it in a killable child process.
#[napi]
pub fn cluster_topic_embeddings(
    embeddings: Float32Array,
    dimensions: u32,
    settings: TopicClusteringSettings,
) -> Result<TopicClusteringResult> {
    let fit = fit_topics(&embeddings, dimensions as usize, &settings)?;
    Ok(TopicClusteringResult {
        status: fit.status.to_owned(),
        labels: Int32Array::new(fit.labels),
        coordinates: Float32Array::new(fit.coordinates),
    })
}

#[derive(Debug, PartialEq)]
struct TopicFit {
    status: &'static str,
    labels: Vec<i32>,
    coordinates: Vec<f32>,
}

fn fit_topics(
    embeddings: &[f32],
    dimensions: usize,
    settings: &TopicClusteringSettings,
) -> Result<TopicFit> {
    if settings.minimum_count < 3 || settings.min_cluster_size < 2 || settings.min_samples < 1 {
        return Err(invalid("Invalid topic clustering settings"));
    }
    if (dimensions == 0 && !embeddings.is_empty())
        || (dimensions > 0 && !embeddings.len().is_multiple_of(dimensions))
    {
        return Err(invalid(
            "Expected a finite embedding matrix with equal dimensions",
        ));
    }
    let count = embeddings.len().checked_div(dimensions).unwrap_or(0);
    let mut vectors = Vec::with_capacity(embeddings.len());
    let mut first_rounded = Vec::new();
    let mut all_identical = true;
    for (row_index, row) in embeddings.chunks(dimensions.max(1)).enumerate() {
        if row.iter().any(|value| !value.is_finite()) {
            return Err(invalid(
                "Expected a finite embedding matrix with equal dimensions",
            ));
        }
        let norm = row
            .iter()
            .fold(0.0_f64, |norm, value| norm.hypot(f64::from(*value)));
        if !norm.is_finite() || norm < 1e-12 {
            return Err(invalid("Expected nonzero embedding vectors"));
        }
        for (column, value) in row.iter().enumerate() {
            let normalized = f64::from(*value) / norm;
            let rounded = (normalized * 1e8).round_ties_even();
            if row_index == 0 {
                first_rounded.push(rounded);
            } else if rounded != first_rounded[column] {
                all_identical = false;
            }
            vectors.push(normalized as f32);
        }
    }
    if count < settings.minimum_count as usize {
        return Ok(TopicFit {
            status: "insufficient_data",
            labels: Vec::new(),
            coordinates: Vec::new(),
        });
    }
    if all_identical {
        return Ok(TopicFit {
            status: "no_topics",
            labels: vec![-1; count],
            coordinates: vec![0.0; count * 2],
        });
    }

    // Identical summaries are laid out once and stacked back before HDBSCAN, so the
    // layout's cost follows distinct summaries while clustering still counts every one.
    let (vectors, twin) = distinct_rows(vectors, dimensions);
    let layout_count = vectors.len() / dimensions;
    let neighbors = (layout_count - 1).min(15).min((layout_count / 3).max(3));
    let reduced_dimensions = 10.min(layout_count - 2).min(dimensions);
    // The neighbour graph ignores output size and min_dist, so both reductions share it.
    let started = Instant::now();
    let graph = reducer(reduced_dimensions, neighbors, 0.0)
        .neighbor_graph(&vectors, dimensions)
        .map_err(|error| failure(error.to_string()))?;
    report_step("neighbor_graph", started);
    let previous = previous_distinct_layout(settings, count, &twin, layout_count)?;
    let map_layout = || -> std::result::Result<Vec<f32>, String> {
        let started = Instant::now();
        let layout = match &previous {
            Some(previous) => reducer(2, neighbors, 0.1)
                .fit_transform_with_graph_from(
                    &vectors,
                    dimensions,
                    &graph,
                    previous,
                    PREVIOUS_LAYOUT_ANCHOR,
                )
                .map_err(|error| error.to_string())
                .and_then(|layout| {
                    if layout.iter().all(|value| value.is_finite()) {
                        Ok(layout)
                    } else {
                        Err("Topic reduction returned invalid coordinates".to_owned())
                    }
                }),
            None => reduce(&vectors, dimensions, 2, neighbors, 0.1, &graph)
                .map_err(|error| error.reason),
        };
        report_step("layout_2d", started);
        layout
    };
    let cluster = || -> Result<Vec<i32>> {
        let started = Instant::now();
        let reduced = reduce(
            &vectors,
            dimensions,
            reduced_dimensions,
            neighbors,
            0.0,
            &graph,
        )?;
        report_step("layout_10d", started);
        let started = Instant::now();
        let data = Array2::from_shape_vec(
            (count, reduced_dimensions),
            stack(&reduced, reduced_dimensions, &twin),
        )
        .map_err(|error| failure(error.to_string()))?;
        let mut clusterer = Hdbscan::new(HdbscanParams {
            min_cluster_size: settings.min_cluster_size as usize,
            // hdbscan-rs includes the sample itself in the neighbor count.
            min_samples: Some((settings.min_samples as usize + 1).min(count)),
            metric: ClusterMetric::Euclidean,
            cluster_selection_method: ClusterSelectionMethod::Eom,
            allow_single_cluster: false,
            ..HdbscanParams::default()
        });
        let labels = clusterer
            .fit_predict(&data.view())
            .map_err(|error| failure(error.to_string()))?;
        report_step("hdbscan", started);
        Ok(labels)
    };
    // Each reduction seeds its own RNG, so both modes produce the same output.
    let (labels, layout) = if settings.parallel_layouts.unwrap_or(false) {
        let (labels, layout) = std::thread::scope(|scope| {
            let map = scope.spawn(map_layout);
            let labels = cluster();
            // Join before returning, so a panicked map thread cannot replace the fit's own error.
            (labels, map.join())
        });
        let labels = labels?;
        let layout = layout.map_err(|_| failure("Topic map layout panicked"))?;
        (labels, layout.map_err(failure)?)
    } else {
        let labels = cluster()?;
        (labels, map_layout().map_err(failure)?)
    };
    let coordinates = twin
        .iter()
        .flat_map(|&row| [layout[row * 2], layout[row * 2 + 1]])
        .collect();

    Ok(TopicFit {
        status: if labels.iter().any(|label| *label >= 0) {
            "complete"
        } else {
            "no_topics"
        },
        labels,
        coordinates,
    })
}

/// The previous 2D position per distinct row (the first placed input row of each), or None to start fresh.
fn previous_distinct_layout(
    settings: &TopicClusteringSettings,
    count: usize,
    twin: &[usize],
    layout_count: usize,
) -> Result<Option<Vec<f32>>> {
    let Some(previous) = &settings.previous_layout else {
        return Ok(None);
    };
    if previous.len() != count * 2 {
        return Err(invalid("Expected one previous x, y pair per row"));
    }
    let mut distinct = vec![f32::NAN; layout_count * 2];
    let mut placed = 0;
    for (row, &target) in twin.iter().enumerate() {
        let (x, y) = (previous[row * 2], previous[row * 2 + 1]);
        if x.is_finite() && y.is_finite() && !distinct[target * 2].is_finite() {
            distinct[target * 2] = x;
            distinct[target * 2 + 1] = y;
            placed += 1;
        }
    }
    Ok((placed >= MIN_PREVIOUS_LAYOUT_ROWS).then_some(distinct))
}

fn reducer(output_dimensions: usize, neighbors: usize, min_dist: f32) -> Holomap {
    Holomap::builder(42)
        .n_components(output_dimensions)
        .n_neighbors(neighbors)
        .min_dist(min_dist)
        .metric(Metric::Cosine)
        .init(Init::Random)
        .build()
}

fn reduce(
    vectors: &[f32],
    dimensions: usize,
    output_dimensions: usize,
    neighbors: usize,
    min_dist: f32,
    graph: &NeighborGraph,
) -> Result<Vec<f32>> {
    let reduced = reducer(output_dimensions, neighbors, min_dist)
        .fit_transform_with_graph(vectors, dimensions, graph)
        .map_err(|error| failure(error.to_string()))?;
    if reduced.len() != vectors.len() / dimensions * output_dimensions
        || reduced.iter().any(|value| !value.is_finite())
    {
        return Err(failure("Topic reduction returned invalid coordinates"));
    }
    Ok(reduced)
}

/// Distinct rows of `vectors`, and for every input row the index of its distinct row.
/// Falls back to every row when too few are distinct to lay out.
fn distinct_rows(vectors: Vec<f32>, dimensions: usize) -> (Vec<f32>, Vec<usize>) {
    let (distinct, twin) = {
        let mut index: HashMap<RowKey<'_>, usize> = HashMap::new();
        let mut distinct = Vec::new();
        let twin: Vec<usize> = vectors
            .chunks(dimensions)
            .map(|row| {
                *index.entry(RowKey(row)).or_insert_with(|| {
                    distinct.extend_from_slice(row);
                    distinct.len() / dimensions - 1
                })
            })
            .collect();
        (distinct, twin)
    };
    if distinct.len() / dimensions < MIN_DISTINCT_LAYOUT_ROWS {
        let rows = twin.len();
        return (vectors, (0..rows).collect());
    }
    (distinct, twin)
}

/// A row borrowed from the embedding matrix, compared bit for bit.
struct RowKey<'a>(&'a [f32]);

impl PartialEq for RowKey<'_> {
    fn eq(&self, other: &Self) -> bool {
        self.0.len() == other.0.len()
            && self
                .0
                .iter()
                .zip(other.0)
                .all(|(left, right)| left.to_bits() == right.to_bits())
    }
}

impl Eq for RowKey<'_> {}

impl std::hash::Hash for RowKey<'_> {
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        for value in self.0 {
            value.to_bits().hash(state);
        }
    }
}

/// Every row's layout position, taken from its distinct row, offset slightly per copy so
/// stacked duplicates stay separate points for HDBSCAN.
fn stack(layout: &[f32], dimensions: usize, twin: &[usize]) -> Vec<f64> {
    let mut copies = vec![0u32; twin.len()];
    let mut points = Vec::with_capacity(twin.len() * dimensions);
    for &row in twin {
        let copy = f64::from(copies[row]);
        copies[row] += 1;
        for column in 0..dimensions {
            let offset = 1e-6 * copy * ((column * 7 + 3) % 5) as f64;
            points.push(f64::from(layout[row * dimensions + column]) + offset);
        }
    }
    points
}

/// Progress line on stderr, so the worker keeps step timings even when it kills the fit.
fn report_step(step: &str, started: Instant) {
    eprintln!("topics-step {step} {}", started.elapsed().as_millis());
}

fn invalid(message: impl Into<String>) -> Error {
    Error::new(Status::InvalidArg, message.into())
}

fn failure(message: impl Into<String>) -> Error {
    Error::new(Status::GenericFailure, message.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> TopicClusteringSettings {
        TopicClusteringSettings {
            minimum_count: 10,
            min_cluster_size: 5,
            min_samples: 2,
            parallel_layouts: None,
            previous_layout: None,
        }
    }

    /// 60 rows of 6 dimensions, back to back.
    fn separated_groups() -> Vec<f32> {
        (0..60)
            .flat_map(|index| {
                let mut vector = vec![0.02; 6];
                vector[index / 20] = 1.0;
                vector[3] = (index % 20) as f32 * 0.001;
                vector[4] = ((index * 7) % 19) as f32 * 0.001;
                vector
            })
            .collect()
    }

    #[test]
    fn rejects_malformed_embeddings_before_reduction() {
        for (embeddings, dimensions) in [
            (vec![0.0; 20], 2),
            ([f32::NAN, 1.0].repeat(10), 2),
            ([f32::INFINITY, 1.0].repeat(10), 2),
            (vec![1.0; 10], 0),
            (vec![1.0, 0.0, 1.0], 2),
        ] {
            assert_eq!(
                fit_topics(&embeddings, dimensions, &settings())
                    .unwrap_err()
                    .status,
                Status::InvalidArg
            );
        }
    }

    #[test]
    fn produces_reproducible_clusters_and_projection_with_either_layout_mode() {
        let sequential = fit_topics(&separated_groups(), 6, &settings()).unwrap();
        let parallel = fit_topics(
            &separated_groups(),
            6,
            &TopicClusteringSettings {
                parallel_layouts: Some(true),
                ..settings()
            },
        )
        .unwrap();
        assert_eq!(sequential, parallel);
        assert_eq!(sequential.status, "complete");
    }

    #[test]
    fn shared_neighbor_graph_matches_independent_reductions() {
        let vectors = separated_groups();
        let graph = reducer(4, 15, 0.0).neighbor_graph(&vectors, 6).unwrap();
        for (output_dimensions, min_dist) in [(4, 0.0), (2, 0.1)] {
            let independent = reducer(output_dimensions, 15, min_dist)
                .fit_transform(&vectors, 6)
                .unwrap();
            let shared = reduce(&vectors, 6, output_dimensions, 15, min_dist, &graph).unwrap();
            assert_eq!(shared, independent);
        }
    }

    #[test]
    fn duplicates_share_their_twin_topic_and_position() {
        let distinct = separated_groups();
        let rows = distinct.len() / 6;
        let result = fit_topics(&distinct.repeat(3), 6, &settings()).unwrap();
        assert_eq!(result.status, "complete");
        for row in 0..rows {
            for copy in 1..3 {
                let other = copy * rows + row;
                assert_eq!(result.labels[other], result.labels[row]);
                assert_eq!(
                    result.coordinates[other * 2..other * 2 + 2],
                    result.coordinates[row * 2..row * 2 + 2]
                );
            }
        }
    }

    #[test]
    fn minimum_cluster_size_can_leave_every_point_unassigned() {
        let mut settings = settings();
        settings.min_cluster_size = 100;
        let result = fit_topics(&separated_groups(), 6, &settings).unwrap();
        assert_eq!(result.status, "no_topics");
        assert_eq!(result.labels, vec![-1; 60]);
        assert_eq!(result.coordinates.len(), 120);
    }
}
