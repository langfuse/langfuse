use std::collections::{HashMap, HashSet};

use hdbscan_rs::labels::assign_labels;
use hdbscan_rs::types::CondensedTreeEdge;
use hdbscan_rs::{ClusterSelectionMethod, Hdbscan, HdbscanParams, Metric as ClusterMetric};
use holomap::{Holomap, Init, Metric, NeighborGraph};
use napi::{Error, Result, Status};
use napi_derive::napi;
use ndarray::Array2;

#[napi(object)]
#[derive(Debug)]
pub struct TopicClusteringSettings {
    pub minimum_count: u32,
    pub min_cluster_size: u32,
    /// Number of neighboring samples, excluding the sample itself.
    pub min_samples: u32,
}

/// Share of a fit's points a topic needs, so maps keep roughly 10 to 20 topics as they grow.
const MIN_TOPIC_SHARE: f64 = 0.02;
/// Largest share one topic may hold; above it, excess of mass returns parents of real topics.
const MAX_TOPIC_SHARE: f64 = 0.6;

#[napi(object)]
#[derive(Debug, PartialEq)]
pub struct TopicClusteringResult {
    pub status: String,
    pub labels: Vec<i32>,
    pub coordinates: Vec<Vec<f64>>,
}

/// Fits topic clusters and a separate 2D display projection in memory.
/// This is CPU-bound and synchronous; call it in a killable child process.
#[napi]
pub fn cluster_topic_embeddings(
    embeddings: Vec<Vec<f64>>,
    settings: TopicClusteringSettings,
) -> Result<TopicClusteringResult> {
    if settings.minimum_count < 3 || settings.min_cluster_size < 2 || settings.min_samples < 1 {
        return Err(invalid("Invalid topic clustering settings"));
    }
    let count = embeddings.len();
    let dimensions = embeddings.first().map_or(0, Vec::len);
    let mut vectors = Vec::new();
    let mut first_rounded = Vec::new();
    let mut all_identical = true;
    for (row_index, row) in embeddings.into_iter().enumerate() {
        if dimensions == 0 || row.len() != dimensions || row.iter().any(|value| !value.is_finite())
        {
            return Err(invalid(
                "Expected a finite embedding matrix with equal dimensions",
            ));
        }
        let norm = row.iter().fold(0.0_f64, |norm, value| norm.hypot(*value));
        if !norm.is_finite() || norm < 1e-12 {
            return Err(invalid("Expected nonzero embedding vectors"));
        }
        for (column, value) in row.into_iter().enumerate() {
            let normalized = value / norm;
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
        return Ok(TopicClusteringResult {
            status: "insufficient_data".to_owned(),
            labels: Vec::new(),
            coordinates: Vec::new(),
        });
    }
    if all_identical {
        return Ok(TopicClusteringResult {
            status: "no_topics".to_owned(),
            labels: vec![-1; count],
            coordinates: vec![vec![0.0, 0.0]; count],
        });
    }

    let neighbors = (count - 1).min(15).min((count / 3).max(3));
    let reduced_dimensions = 10.min(count - 2).min(dimensions);
    // The neighbour graph ignores output size and min_dist, so both reductions share it.
    let graph = reducer(reduced_dimensions, neighbors, 0.0)
        .neighbor_graph(&vectors, dimensions)
        .map_err(|error| failure(error.to_string()))?;
    let reduced = reduce(
        &vectors,
        dimensions,
        reduced_dimensions,
        neighbors,
        0.0,
        &graph,
    )?;
    let data = Array2::from_shape_vec(
        (count, reduced_dimensions),
        reduced.into_iter().map(f64::from).collect(),
    )
    .map_err(|error| failure(error.to_string()))?;
    let mut clusterer = Hdbscan::new(HdbscanParams {
        min_cluster_size: (settings.min_cluster_size as usize)
            .max((count as f64 * MIN_TOPIC_SHARE).round() as usize),
        // hdbscan-rs includes the sample itself in the neighbor count.
        min_samples: Some((settings.min_samples as usize + 1).min(count)),
        metric: ClusterMetric::Euclidean,
        cluster_selection_method: ClusterSelectionMethod::Eom,
        allow_single_cluster: false,
        ..HdbscanParams::default()
    });
    clusterer
        .fit(&data.view())
        .map_err(|error| failure(error.to_string()))?;
    let tree = clusterer
        .condensed_tree()
        .ok_or_else(|| failure("HDBSCAN returned no cluster tree"))?;
    let max_size = (count as f64 * MAX_TOPIC_SHARE) as usize;
    let labels = assign_labels(tree, &capped_eom(tree, count, max_size), count, false, 0.0);
    let coordinates = reduce(&vectors, dimensions, 2, neighbors, 0.1, &graph)?
        .as_chunks::<2>()
        .0
        .iter()
        .map(|point| point.iter().copied().map(f64::from).collect())
        .collect();

    Ok(TopicClusteringResult {
        status: if labels.iter().any(|label| *label >= 0) {
            "complete"
        } else {
            "no_topics"
        }
        .to_owned(),
        labels,
        coordinates,
    })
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

/// Excess-of-mass selection (as in hdbscan-rs) that never selects a cluster above
/// `max_size` points while it has child clusters to take its place, like
/// scikit-learn's `max_cluster_size`. Leaves stay selectable; the root never is.
fn capped_eom(tree: &[CondensedTreeEdge], points: usize, max_size: usize) -> HashSet<usize> {
    let Some(clusters) = ClusterTree::new(tree, points) else {
        return HashSet::new();
    };
    let mut best: HashMap<usize, f64> = HashMap::new();
    let mut selected = HashSet::new();
    for cluster in clusters.bottom_up() {
        let own = clusters.stability(cluster);
        let Some(children) = clusters.children.get(&cluster) else {
            best.insert(cluster, own);
            if cluster != clusters.root {
                selected.insert(cluster);
            }
            continue;
        };
        let below: f64 = children.iter().map(|child| best[child]).sum();
        let eligible = cluster != clusters.root && clusters.size[&cluster] <= max_size;
        if eligible && own >= below {
            best.insert(cluster, own);
            clusters.deselect_descendants(cluster, &mut selected);
            selected.insert(cluster);
        } else {
            best.insert(cluster, below);
        }
    }
    selected
}

/// The cluster nodes of an hdbscan-rs condensed tree, indexed for selection.
struct ClusterTree {
    root: usize,
    birth: HashMap<usize, f64>,
    size: HashMap<usize, usize>,
    children: HashMap<usize, Vec<usize>>,
    stability: HashMap<usize, f64>,
}

impl ClusterTree {
    fn new(tree: &[CondensedTreeEdge], points: usize) -> Option<Self> {
        let root = tree.iter().map(|edge| edge.parent).min()?;
        let mut clusters = Self {
            root,
            birth: HashMap::from([(root, 0.0)]),
            size: HashMap::from([(root, points)]),
            children: HashMap::new(),
            stability: HashMap::new(),
        };
        for edge in tree.iter().filter(|edge| edge.child >= points) {
            clusters.birth.insert(edge.child, edge.lambda_val);
            clusters.size.insert(edge.child, edge.child_size);
            clusters
                .children
                .entry(edge.parent)
                .or_default()
                .push(edge.child);
        }
        for edge in tree {
            *clusters.stability.entry(edge.parent).or_default() +=
                (edge.lambda_val - clusters.birth[&edge.parent]) * edge.child_size as f64;
        }
        Some(clusters)
    }

    /// Children have larger IDs than their parents, so descending IDs visit them first.
    fn bottom_up(&self) -> Vec<usize> {
        let mut clusters: Vec<usize> = self.birth.keys().copied().collect();
        clusters.sort_unstable_by(|left, right| right.cmp(left));
        clusters
    }

    fn stability(&self, cluster: usize) -> f64 {
        self.stability.get(&cluster).copied().unwrap_or(0.0)
    }

    fn deselect_descendants(&self, cluster: usize, selected: &mut HashSet<usize>) {
        let mut stack = self.children.get(&cluster).cloned().unwrap_or_default();
        while let Some(descendant) = stack.pop() {
            selected.remove(&descendant);
            stack.extend(self.children.get(&descendant).into_iter().flatten());
        }
    }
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
        }
    }

    fn separated_groups() -> Vec<Vec<f64>> {
        (0..60)
            .map(|index| {
                let mut vector = vec![0.02; 6];
                vector[index / 20] = 1.0;
                vector[3] = (index % 20) as f64 * 0.001;
                vector[4] = ((index * 7) % 19) as f64 * 0.001;
                vector
            })
            .collect()
    }

    #[test]
    fn rejects_malformed_embeddings_before_reduction() {
        for embeddings in [
            vec![vec![0.0, 0.0]; 10],
            vec![vec![f64::NAN, 1.0]; 10],
            vec![vec![f64::INFINITY, 1.0]; 10],
            vec![vec![]; 10],
            vec![vec![1.0, 0.0], vec![1.0]],
        ] {
            assert_eq!(
                cluster_topic_embeddings(embeddings, settings())
                    .unwrap_err()
                    .status,
                Status::InvalidArg
            );
        }
    }

    #[test]
    fn produces_reproducible_clusters_and_projection() {
        let first = cluster_topic_embeddings(separated_groups(), settings()).unwrap();
        let second = cluster_topic_embeddings(separated_groups(), settings()).unwrap();
        assert_eq!(first, second);
        assert_eq!(first.status, "complete");
    }

    #[test]
    fn shared_neighbor_graph_matches_independent_reductions() {
        let vectors: Vec<f32> = separated_groups()
            .into_iter()
            .flatten()
            .map(|value| value as f32)
            .collect();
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
    fn capped_eom_selects_children_of_a_parent_above_the_size_cap() {
        let edge = |parent, child, lambda_val, child_size| CondensedTreeEdge {
            parent,
            child,
            lambda_val,
            child_size,
        };
        // Root 10 holds cluster 11 (9 of 10 points), which splits into 12 and 13.
        // Cluster 11 persists long, so plain excess of mass keeps it over its children.
        let mut tree = vec![
            edge(10, 9, 0.1, 1),
            edge(10, 11, 0.1, 9),
            edge(11, 12, 9.0, 4),
            edge(11, 13, 9.0, 5),
        ];
        tree.extend((0..4).map(|point| edge(12, point, 9.5, 1)));
        tree.extend((4..9).map(|point| edge(13, point, 9.5, 1)));
        assert_eq!(capped_eom(&tree, 10, 10), HashSet::from([11]));
        assert_eq!(capped_eom(&tree, 10, 6), HashSet::from([12, 13]));
        // A leaf above the cap has nothing to replace it, so it stays a topic.
        assert_eq!(capped_eom(&tree, 10, 3), HashSet::from([12, 13]));
    }

    #[test]
    fn minimum_cluster_size_can_leave_every_point_unassigned() {
        let mut settings = settings();
        settings.min_cluster_size = 100;
        let result = cluster_topic_embeddings(separated_groups(), settings).unwrap();
        assert_eq!(result.status, "no_topics");
        assert_eq!(result.labels, vec![-1; 60]);
        assert_eq!(result.coordinates.len(), 60);
    }
}
