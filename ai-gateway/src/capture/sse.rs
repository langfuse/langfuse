//! Incremental SSE framing. A bad or oversized event only affects capture.
pub(crate) const UTF8_BOM: [u8; 3] = [0xEF, 0xBB, 0xBF];

/// Strips a single leading UTF-8 BOM (`0xEF 0xBB 0xBF`) at stream offset 0,
/// handling BOMs split across arbitrary chunks so SSE field parsing matches
/// WHATWG `TextDecoder` / `EventSource` clients.
#[derive(Default)]
pub(crate) struct BomStripper {
    len: u8,
    done: bool,
}

impl BomStripper {
    /// Returns `(flushed_partial_prefix, remaining_slice)` after stripping any
    /// single leading UTF-8 BOM at byte offset 0.
    pub(crate) fn strip<'a>(&mut self, bytes: &'a [u8]) -> (&'static [u8], &'a [u8]) {
        if self.done {
            return (&[], bytes);
        }
        for (idx, &byte) in bytes.iter().enumerate() {
            let pos = usize::from(self.len);
            if UTF8_BOM.get(pos) == Some(&byte) {
                self.len += 1;
                if usize::from(self.len) == UTF8_BOM.len() {
                    self.done = true;
                    self.len = 0;
                    return (&[], bytes.get(idx + 1..).unwrap_or_default());
                }
            } else {
                self.done = true;
                let prefix = UTF8_BOM.get(..pos).unwrap_or_default();
                self.len = 0;
                return (prefix, bytes.get(idx..).unwrap_or_default());
            }
        }
        (&[], &[])
    }

    pub(crate) fn flush_partial(&mut self) -> &'static [u8] {
        if self.done || self.len == 0 {
            return &[];
        }
        let pos = usize::from(self.len);
        self.done = true;
        self.len = 0;
        UTF8_BOM.get(..pos).unwrap_or_default()
    }
}

/// Extracts the value portion of an SSE `data` field line (`data: ...` or `data`).
pub(crate) fn sse_data_value(line: &[u8]) -> Option<&[u8]> {
    line.strip_prefix(b"data:")
        .map(|value| value.strip_prefix(b" ").unwrap_or(value))
        .or_else(|| (line == b"data").then_some(b"".as_slice()))
}

#[derive(Default)]
pub(crate) struct SseDecoder {
    bom: BomStripper,
    line: Vec<u8>,
    data: Vec<u8>,
    line_nonempty: bool,
    skip_lf: bool,
    state: EventState,
    pub incomplete: bool,
}

#[derive(Default)]
enum EventState {
    #[default]
    Collecting,
    Discarding,
}

impl SseDecoder {
    pub(crate) fn push(&mut self, bytes: &[u8], limit: usize, mut event: impl FnMut(&[u8])) {
        let (prefix, rest) = self.bom.strip(bytes);
        if !prefix.is_empty() {
            self.push_decoded(prefix, limit, &mut event);
        }
        self.push_decoded(rest, limit, &mut event);
    }

    fn push_decoded(&mut self, bytes: &[u8], limit: usize, event: &mut impl FnMut(&[u8])) {
        for &byte in bytes {
            if self.skip_lf {
                self.skip_lf = false;
                if byte == b'\n' {
                    continue;
                }
            }
            if byte == b'\r' || byte == b'\n' {
                self.end_line(event);
                self.skip_lf = byte == b'\r';
            } else {
                self.line_nonempty = true;
                if matches!(self.state, EventState::Collecting) {
                    if self.line.len() + self.data.len() >= limit {
                        self.incomplete = true;
                        self.state = EventState::Discarding;
                        self.line.clear();
                        self.data.clear();
                    } else {
                        self.line.push(byte);
                    }
                }
            }
        }
    }

    fn end_line(&mut self, event: &mut impl FnMut(&[u8])) {
        if !self.line_nonempty {
            if matches!(self.state, EventState::Collecting)
                && let Some((_, payload)) = self.data.split_last()
            {
                event(payload);
            }
            self.data.clear();
            self.state = EventState::Collecting;
        } else if matches!(self.state, EventState::Collecting)
            && let Some(value) = sse_data_value(&self.line)
        {
            self.data.extend_from_slice(value);
            self.data.push(b'\n');
        }
        self.line.clear();
        self.line_nonempty = false;
    }

    pub(super) fn buffered_len(&self) -> usize {
        self.line.len() + self.data.len()
    }

    pub(super) fn finish(&self) -> bool {
        !self.incomplete
            && !self.line_nonempty
            && self.data.is_empty()
            && matches!(self.state, EventState::Collecting)
    }
}
