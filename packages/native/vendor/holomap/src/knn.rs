//! Exact brute-force k-nearest-neighbours — deterministic by construction.
//!
//! Semantics mirror the reference pipeline's exact path: each point's
//! neighbour list is sorted by `(distance, index)` — ties broken by the
//! lower index — and includes the point itself (distance 0). With exact
//! duplicates a point's own index may legitimately appear *after* a
//! lower-indexed duplicate; Stage 2 zeroes self-edges, so this matches
//! umap-learn's behaviour on the same lists.

use std::cmp::Ordering;
use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};

use crate::metric::{Metric, cosine, euclidean};

/// kNN graph in row-major `n × k` layout.
pub struct Knn {
    pub k: usize,
    /// `indices[i*k + j]` = index of point `i`'s `j`-th nearest neighbour.
    pub indices: Vec<u32>,
    /// `dists[i*k + j]` = distance to that neighbour.
    pub dists: Vec<f32>,
}

/// Exact kNN over `n_features`-dimensional points stored row-major in `data`.
pub fn exact_knn(data: &[f32], n_features: usize, k: usize, metric: Metric) -> Knn {
    let n = data.len() / n_features;
    let dist = match metric {
        Metric::Euclidean => euclidean,
        Metric::Cosine => cosine,
    };
    // (distance, index) total order — total_cmp keeps the order total and
    // deterministic; ties broken by lower index.
    let order =
        |x: &(f32, u32), y: &(f32, u32)| -> Ordering { x.0.total_cmp(&y.0).then(x.1.cmp(&y.1)) };
    // Each row keeps its k best candidates ascending by `order`. Distances
    // are computed once per unordered pair and shared by both rows: both
    // metrics are orientation-invariant bit-for-bit — euclidean squares
    // (y−x) = −(x−y) with identical index-order accumulation, and cosine's
    // products commute exactly (na/nb swap under a commuting multiply). So
    // each row sees the same candidate multiset as the per-endpoint form,
    // indices are unique per row, and the sel smallest under the total order
    // form a unique set independent of arrival order.
    let sel = k.min(n);
    // bounded insertion: binary-search the ascending row; past-position-sel
    // candidates can never make the sel smallest and are dropped
    let insert = |row: &mut Vec<(f32, u32)>, cand: (f32, u32)| {
        let pos = row
            .binary_search_by(|e| order(e, &cand))
            .unwrap_or_else(|p| p);
        if pos >= sel {
            return;
        }
        row.insert(pos, cand);
        if row.len() > sel {
            row.pop();
        }
    };
    let mut rows: Vec<Vec<(f32, u32)>> = Vec::with_capacity(n);
    for i in 0..n {
        // seed the self slot at exactly 0.0 rather than running the metric on
        // a point against itself: cosine of a point with itself leaves a ±ULP
        // residue that poisons Stage 2's first-non-zero rho rule. Self is not
        // guaranteed to survive — lower-indexed exact duplicates tie at zero
        // and the (distance,index) tie-break evicts it, matching the
        // reference's full sort; the 0.0 seed only fixes the value when present
        let row: Vec<(f32, u32)> = if sel > 0 {
            vec![(0.0, i as u32)]
        } else {
            vec![]
        };
        rows.push(row);
    }
    for i in 0..n {
        let a = &data[i * n_features..(i + 1) * n_features];
        for j in i + 1..n {
            let b = &data[j * n_features..(j + 1) * n_features];
            let d = dist(a, b);
            insert(&mut rows[i], (d, j as u32));
            insert(&mut rows[j], (d, i as u32));
        }
    }
    let mut indices = Vec::with_capacity(n * sel);
    let mut dists = Vec::with_capacity(n * sel);
    for row in rows {
        for (d, j) in row {
            indices.push(j);
            dists.push(d);
        }
    }
    Knn { k, indices, dists }
}

/// Cosine kNN in `f32` for the reductions' neighbour graph: rows are normalised once,
/// then `1 − dot` is computed in cache tiles. Same `(distance, index)` order and self-slot
/// rule as [`exact_knn`]; lists differ from it only where `f32` rounding reorders near-ties.
pub fn cosine_knn(data: &[f32], n_features: usize, k: usize) -> Knn {
    let n = data.len() / n_features;
    let mut unit = data.to_vec();
    for row in unit.chunks_exact_mut(n_features) {
        let norm = row.iter().map(|x| x * x).sum::<f32>().sqrt();
        if norm > 0.0 {
            row.iter_mut().for_each(|x| *x /= norm);
        }
    }
    // f32 rounding leaves identical rows a small residue that would become rho, so rows that
    // `exact_knn` puts at 0 (bitwise duplicates, and any pair with an all-zero row) get exactly 0.
    let twin = identical_rows(data, n_features);
    let zero: Vec<bool> = data
        .chunks_exact(n_features)
        .map(|row| row.iter().all(|&x| x == 0.0))
        .collect();
    let sel = k.min(n);
    let order =
        |x: &(f32, u32), y: &(f32, u32)| -> Ordering { x.0.total_cmp(&y.0).then(x.1.cmp(&y.1)) };
    let insert = |row: &mut Vec<(f32, u32)>, cand: (f32, u32)| {
        if row.len() == sel && order(&cand, &row[sel - 1]) != Ordering::Less {
            return;
        }
        let pos = row
            .binary_search_by(|e| order(e, &cand))
            .unwrap_or_else(|p| p);
        row.insert(pos, cand);
        if row.len() > sel {
            row.pop();
        }
    };
    let mut rows: Vec<Vec<(f32, u32)>> = (0..n)
        .map(|i| {
            let mut row = Vec::with_capacity(sel + 1);
            if sel > 0 {
                row.push((0.0, i as u32));
            }
            row
        })
        .collect();
    const TILE: usize = 64;
    for ib in (0..n).step_by(TILE) {
        for jb in (ib..n).step_by(TILE) {
            for i in ib..(ib + TILE).min(n) {
                let a = &unit[i * n_features..(i + 1) * n_features];
                for j in jb.max(i + 1)..(jb + TILE).min(n) {
                    let b = &unit[j * n_features..(j + 1) * n_features];
                    let d = if twin[i] == twin[j] || zero[i] || zero[j] {
                        0.0
                    } else {
                        (1.0 - dot(a, b)).max(0.0)
                    };
                    insert(&mut rows[i], (d, j as u32));
                    insert(&mut rows[j], (d, i as u32));
                }
            }
        }
    }
    let mut indices = Vec::with_capacity(n * sel);
    let mut dists = Vec::with_capacity(n * sel);
    for row in rows {
        for (d, j) in row {
            indices.push(j);
            dists.push(d);
        }
    }
    Knn { k, indices, dists }
}

/// For every row, the index of the first row with the same bits.
fn identical_rows(data: &[f32], n_features: usize) -> Vec<u32> {
    let rows: Vec<&[f32]> = data.chunks_exact(n_features).collect();
    let same = |a: &[f32], b: &[f32]| a.iter().zip(b).all(|(x, y)| x.to_bits() == y.to_bits());
    let mut seen: HashMap<u64, Vec<u32>> = HashMap::new();
    rows.iter()
        .enumerate()
        .map(|(i, row)| {
            let mut hasher = DefaultHasher::new();
            row.iter().for_each(|x| x.to_bits().hash(&mut hasher));
            let candidates = seen.entry(hasher.finish()).or_default();
            match candidates.iter().find(|&&j| same(rows[j as usize], row)) {
                Some(&j) => j,
                None => {
                    candidates.push(i as u32);
                    i as u32
                }
            }
        })
        .collect()
}

// Eight independent lanes let the compiler vectorise the sum; the summation order is fixed.
fn dot(a: &[f32], b: &[f32]) -> f32 {
    let (ca, ra) = a.as_chunks::<8>();
    let (cb, rb) = b.as_chunks::<8>();
    let mut acc = [0.0f32; 8];
    for (x, y) in ca.iter().zip(cb) {
        for ((lane, x), y) in acc.iter_mut().zip(x).zip(y) {
            *lane += x * y;
        }
    }
    let mut sum = acc.iter().sum::<f32>();
    for (x, y) in ra.iter().zip(rb) {
        sum += x * y;
    }
    sum
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Four points on a line: 0.0, 1.0, 3.0, 7.0 (1-d).
    const LINE: [f32; 4] = [0.0, 1.0, 3.0, 7.0];

    #[test]
    fn knn_sorted_by_distance_self_first() {
        let knn = exact_knn(&LINE, 1, 3, Metric::Euclidean);
        // point 1 (at 1.0): self, then 0 (d=1), then 2 (d=2)
        assert_eq!(&knn.indices[3..6], &[1, 0, 2]);
        assert_eq!(&knn.dists[3..6], &[0.0, 1.0, 2.0]);
        // point 3 (at 7.0): self, then 2 (d=4), then 1 (d=6)
        assert_eq!(&knn.indices[9..12], &[3, 2, 1]);
        assert_eq!(&knn.dists[9..12], &[0.0, 4.0, 6.0]);
    }

    #[test]
    fn knn_ties_broken_by_lower_index() {
        // point 2 duplicates point 0 → for BOTH, the d=0 tie lists 0 before 2
        let data: [f32; 3] = [5.0, 9.0, 5.0];
        let knn = exact_knn(&data, 1, 2, Metric::Euclidean);
        assert_eq!(&knn.indices[0..2], &[0, 2]); // point 0: self wins tie
        assert_eq!(&knn.indices[4..6], &[0, 2]); // point 2: 0 precedes self
        assert_eq!(&knn.dists[4..6], &[0.0, 0.0]);
    }

    #[test]
    fn knn_cosine_self_distance_exactly_zero() {
        // cosine(a, a) through the metric leaves a ±ULP residue; the kNN
        // layer must report the self slot as exactly 0.0 so rho's
        // first-non-zero rule never grabs the epsilon
        let data: [f32; 4] = [0.3, 0.7, 0.31, 0.69]; // nearly parallel pair
        let knn = exact_knn(&data, 2, 2, Metric::Cosine);
        assert_eq!(knn.dists[0], 0.0);
        assert_eq!(knn.dists[2], 0.0);
        assert!(knn.dists[1] > 0.0 && knn.dists[3] > 0.0);
    }

    #[test]
    fn knn_cosine_orders_by_angle_not_magnitude() {
        // 2-d: point 0 = (1,0); point 1 = (100, 1) tiny angle, huge magnitude;
        // point 2 = (0.1, 0.1) at 45°. Cosine kNN for 0 must rank 1 over 2.
        let data: [f32; 6] = [1.0, 0.0, 100.0, 1.0, 0.1, 0.1];
        let knn = exact_knn(&data, 2, 3, Metric::Cosine);
        assert_eq!(&knn.indices[0..3], &[0, 1, 2]);
        assert!(knn.dists[1] < knn.dists[2]);
    }

    #[test]
    fn cosine_knn_matches_exact_knn_at_embedding_width() {
        // 300 pseudo-random 1024-d rows with three duplicate pairs and two all-zero rows
        let dims = 1024;
        let mut state = 0x2545_f491_4f6c_dd1du64;
        let mut data: Vec<f32> = (0..300 * dims)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                (state >> 40) as f32 / (1u64 << 24) as f32 - 0.5
            })
            .collect();
        for (from, to) in [(0, 2), (10, 200), (37, 299)] {
            let row = data[from * dims..(from + 1) * dims].to_vec();
            data[to * dims..(to + 1) * dims].copy_from_slice(&row);
        }
        for zero in [50, 51] {
            data[zero * dims..(zero + 1) * dims].fill(0.0);
        }
        let exact = exact_knn(&data, dims, 15, Metric::Cosine);
        let fast = cosine_knn(&data, dims, 15);
        for i in 0..300 {
            let (fi, ei) = (
                &fast.indices[i * 15..][..15],
                &exact.indices[i * 15..][..15],
            );
            let (fd, ed) = (&fast.dists[i * 15..][..15], &exact.dists[i * 15..][..15]);
            // Duplicates and zero rows are exactly 0; the f64 path can leave them 1e-16 apart,
            // which reorders that zero-distance prefix but nothing after it.
            let ties = fd.iter().take_while(|&&d| d == 0.0).count();
            assert!(ed[..ties].iter().all(|&d| d < 1e-12), "row {i}");
            let (mut a, mut b) = (fi[..ties].to_vec(), ei[..ties].to_vec());
            a.sort();
            b.sort();
            assert_eq!(a, b, "row {i}");
            assert_eq!(fi[ties..], ei[ties..], "row {i}");
            for (a, b) in fd.iter().zip(ed) {
                assert!((a - b).abs() < 1e-5, "row {i}");
            }
        }
        assert!(
            [(0, 2), (10, 200), (37, 299)]
                .iter()
                .all(|&(a, b)| { fast.indices[a * 15..][..15].contains(&(b as u32)) })
        );
    }
}
