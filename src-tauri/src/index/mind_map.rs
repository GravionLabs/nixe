//! The tree of a topic (#1233): a breadth-first walk over the resolved links of the index, from a
//! note or from the hits of a search.

use std::collections::HashSet;

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::search::{self, SearchRoot, Stop};
use super::NOT_HIGHLIGHT;
use crate::command_error::CommandError;

/// The largest `depth`; the smallest is 1.
pub const MAX_DEPTH: u32 = 4;
/// Notes below one note. The topic of a query takes all its hits (`search::MAX_HITS`).
pub const MAX_NOTES_PER_NODE: usize = 20;
/// Nodes of a tree, headings and the root included.
pub const MAX_NODES: usize = 200;
/// The deepest heading level shown.
const MAX_HEADING_LEVEL: u8 = 3;

/// Where a tree starts.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Start {
    /// A note: `root` is the folder of its root, `path` is relative to it.
    Note { root: String, path: String },
    /// A search query, as the workspace search takes it.
    Query(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NodeKind {
    Topic,
    Note,
    Heading,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub kind: NodeKind,
    pub label: String,
    /// The folder of the root of the note; `None` for the topic of a query.
    pub root_path: Option<String>,
    /// Path of the note relative to its root; `None` for the topic of a query.
    pub path: Option<String>,
    /// The text of the heading, for a heading node.
    pub heading: Option<String>,
    pub children: Vec<Node>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct MindMap {
    pub root: Node,
    /// Something was left out because of a limit.
    pub truncated: bool,
}

/// A note by the index of its root and its path.
type Key = (usize, String);

/// A node while the tree grows; `children` are positions in the list of all nodes.
struct Slot {
    node: Node,
    children: Vec<usize>,
    /// Set for a note: the walk continues from it.
    key: Option<Key>,
}

struct Tree<'a> {
    roots: &'a [SearchRoot<'a>],
    slots: Vec<Slot>,
    /// The notes that are in the tree, or were left out at their smallest depth.
    seen: HashSet<Key>,
    truncated: bool,
}

impl Tree<'_> {
    /// Adds `node` below `parent`; `None` when the tree is full.
    fn add(&mut self, parent: Option<usize>, node: Node, key: Option<Key>) -> Option<usize> {
        if self.slots.len() >= MAX_NODES {
            self.truncated = true;
            return None;
        }
        let at = self.slots.len();
        self.slots.push(Slot {
            node,
            children: Vec::new(),
            key,
        });
        if let Some(parent) = parent {
            self.slots[parent].children.push(at);
        }
        Some(at)
    }

    fn note(&self, key: &Key, title: String) -> Node {
        Node {
            kind: NodeKind::Note,
            label: title,
            root_path: Some(self.roots[key.0].path.to_string()),
            path: Some(key.1.clone()),
            heading: None,
            children: Vec::new(),
        }
    }

    /// The headings of the note at `parent`, levels 1 to 3, each below the last higher one.
    fn add_headings(&mut self, parent: usize, key: &Key) -> rusqlite::Result<()> {
        let headings: Vec<(u8, String)> = self.roots[key.0]
            .conn
            .prepare(
                "SELECT h.level, h.text FROM headings h JOIN notes n ON n.id = h.note_id \
                 WHERE n.path = ?1 AND h.level <= ?2 ORDER BY h.position",
            )?
            .query_map(rusqlite::params![key.1, MAX_HEADING_LEVEL], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })?
            .collect::<Result<_, _>>()?;
        let mut open: Vec<(u8, usize)> = Vec::new();
        for (level, text) in headings {
            while open.last().is_some_and(|(l, _)| *l >= level) {
                open.pop();
            }
            let node = Node {
                kind: NodeKind::Heading,
                label: text.clone(),
                heading: Some(text),
                ..self.note(key, String::new())
            };
            let above = open.last().map_or(parent, |(_, at)| *at);
            let Some(at) = self.add(Some(above), node, None) else {
                break;
            };
            open.push((level, at));
        }
        Ok(())
    }

    /// Adds one level: below each note of `parents` its neighbors that are not in the tree yet.
    /// Returns the added nodes.
    fn grow(&mut self, parents: &[usize]) -> rusqlite::Result<Vec<usize>> {
        let mut added = Vec::new();
        let mut left_out = Vec::new();
        for &parent in parents {
            let Some(key) = self.slots[parent].key.clone() else {
                continue;
            };
            let mut count = 0;
            for (path, title) in neighbors(self.roots[key.0].conn, &key.1)? {
                let next = (key.0, path);
                if self.seen.contains(&next) {
                    continue;
                }
                let at = if count < MAX_NOTES_PER_NODE {
                    let node = self.note(&next, title);
                    self.add(Some(parent), node, Some(next.clone()))
                } else {
                    None
                };
                match at {
                    Some(at) => {
                        count += 1;
                        added.push(at);
                        self.seen.insert(next);
                    }
                    // Another note of this level may still take it.
                    None => left_out.push(next),
                }
            }
        }
        for key in left_out {
            // Left out at its smallest depth: it does not come back further down.
            if self.seen.insert(key) {
                self.truncated = true;
            }
        }
        Ok(added)
    }
}

/// The node at `at` with its children; the recursion is as deep as the tree.
fn assemble(slots: &[Slot], at: usize) -> Node {
    let slot = &slots[at];
    Node {
        children: slot.children.iter().map(|&i| assemble(slots, i)).collect(),
        ..slot.node.clone()
    }
}

/// The title of the note at `path`; `None` when the index has no such note.
fn title_of(conn: &Connection, path: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        &format!("SELECT n.title FROM notes n WHERE n.path = ?1 AND {NOT_HIGHLIGHT}"),
        [path],
        |r| r.get(0),
    )
    .optional()
}

/// The notes `path` links to, in the order of the links, then the notes that link to it, by path.
/// Path and title; a note that is both is listed twice. Attachments and unresolved links are no
/// notes of the index and drop out with the join.
fn neighbors(conn: &Connection, path: &str) -> rusqlite::Result<Vec<(String, String)>> {
    let outgoing = format!(
        "SELECT n.path, n.title FROM links l \
         JOIN notes s ON s.id = l.source_id JOIN notes n ON n.path = l.resolved \
         WHERE s.path = ?1 AND {NOT_HIGHLIGHT} ORDER BY l.id"
    );
    let incoming = format!(
        "SELECT n.path, n.title FROM links l JOIN notes n ON n.id = l.source_id \
         WHERE l.resolved = ?1 AND {NOT_HIGHLIGHT} ORDER BY n.path"
    );
    let mut out: Vec<(String, String)> = Vec::new();
    let mut listed = HashSet::new();
    for sql in [outgoing, incoming] {
        let mut stmt = conn.prepare_cached(&sql)?;
        let rows = stmt.query_map([path], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        for row in rows {
            let row = row?;
            if listed.insert(row.0.clone()) {
                out.push(row);
            }
        }
    }
    Ok(out)
}

/// The tree around `start`, `depth` levels of notes deep (1 to 4). A note stays in its root; a
/// query covers all `roots`. Every note appears once, at its smallest depth.
#[cfg(test)]
pub fn build(roots: &[SearchRoot], start: &Start, depth: u32) -> Result<MindMap, String> {
    Ok(build_until(roots, start, depth, &Stop::never())?)
}

/// `build` whose search `stop` may end.
pub fn build_until(
    roots: &[SearchRoot],
    start: &Start,
    depth: u32,
    stop: &Stop,
) -> Result<MindMap, CommandError> {
    if !(1..=MAX_DEPTH).contains(&depth) {
        return Err(format!("the depth is 1 to {MAX_DEPTH}, not {depth}").into());
    }
    let db = |e: rusqlite::Error| e.to_string();
    let mut tree = Tree {
        roots,
        slots: Vec::new(),
        seen: HashSet::new(),
        truncated: false,
    };
    // The notes of the last level, and how many levels are there already.
    let (mut level, levels) = match start {
        Start::Note { root, path } => {
            let i = roots
                .iter()
                .position(|r| r.path == root)
                .ok_or_else(|| format!("{root}: not a root of this workspace"))?;
            let title = title_of(roots[i].conn, path)
                .map_err(db)?
                .ok_or_else(|| format!("{path}: no such note"))?;
            let key = (i, path.clone());
            let node = tree.note(&key, title);
            tree.seen.insert(key.clone());
            let top = tree.add(None, node, Some(key.clone()));
            if let Some(top) = top {
                tree.add_headings(top, &key).map_err(db)?;
            }
            (top.into_iter().collect::<Vec<_>>(), 0)
        }
        Start::Query(query) => {
            let topic = Node {
                kind: NodeKind::Topic,
                label: query.clone(),
                root_path: None,
                path: None,
                heading: None,
                children: Vec::new(),
            };
            let top = tree.add(None, topic, None);
            let hits = search::search_roots_until(roots, query, stop)?;
            // The search stops at its limit without saying whether there is more.
            tree.truncated |= hits.len() >= search::MAX_HITS;
            let mut level = Vec::new();
            for hit in hits.into_iter().filter(|h| h.highlight.is_none()) {
                let Some(i) = roots
                    .iter()
                    .position(|r| hit.root_path.as_deref() == Some(r.path))
                else {
                    continue;
                };
                let key = (i, hit.path);
                // A damaged highlight file is a hit without `highlight`, but still no note.
                if super::is_highlight(&key.1) || !tree.seen.insert(key.clone()) {
                    continue;
                }
                let node = tree.note(&key, hit.title);
                level.extend(tree.add(top, node, Some(key)));
            }
            (level, 1)
        }
    };
    for _ in levels..depth {
        level = tree.grow(&level).map_err(db)?;
    }
    Ok(MindMap {
        root: assemble(&tree.slots, 0),
        truncated: tree.truncated,
    })
}
