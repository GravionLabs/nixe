//! The graph of the vault (#1225): every note, the files the notes link to, the targets that name
//! no file and the links between them.

use std::collections::{HashMap, HashSet};

use rusqlite::Connection;
use serde::Serialize;

use super::read::{file_name, is_hidden};
use super::search::SearchRoot;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NodeKind {
    Note,
    Attachment,
    Unresolved,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GraphNode {
    /// Position of the root of the node in `roots`.
    pub root: usize,
    /// Path relative to the root; `None` for an unresolved target.
    pub path: Option<String>,
    /// The title of a note, the name of an attachment, the written target of an unresolved link.
    pub title: String,
    pub kind: NodeKind,
    pub tags: Vec<String>,
}

/// The nodes of one root and the links between them, as positions in `nodes`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Graph {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<[usize; 2]>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GraphRoot {
    pub name: String,
    pub path: String,
}

/// The graph of all roots of a vault or workspace.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VaultGraph {
    pub roots: Vec<GraphRoot>,
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<[usize; 2]>,
}

/// The graphs of `roots` in one; no edge leaves its root.
pub fn join(roots: &[SearchRoot]) -> rusqlite::Result<VaultGraph> {
    let mut all = VaultGraph {
        roots: Vec::new(),
        nodes: Vec::new(),
        edges: Vec::new(),
    };
    for (i, root) in roots.iter().enumerate() {
        let one = graph(root.conn)?;
        let offset = all.nodes.len();
        all.roots.push(GraphRoot {
            name: root.name.to_string(),
            path: root.path.to_string(),
        });
        all.nodes
            .extend(one.nodes.into_iter().map(|n| GraphNode { root: i, ..n }));
        all.edges
            .extend(one.edges.into_iter().map(|[s, t]| [s + offset, t + offset]));
    }
    Ok(all)
}

/// The graph of one index (`root` is 0): every note that is not hidden, another file only when
/// a note links to it, one node per written target that is missing or ambiguous. Several links
/// in one direction are one edge, a link of a note to itself is none.
pub fn graph(conn: &Connection) -> rusqlite::Result<Graph> {
    // One transaction, so every statement sees the same state of the index.
    let tx = conn.unchecked_transaction()?;
    let mut graph = Graph::default();
    // Row id and path of a note to its position in `nodes`.
    let mut by_id: HashMap<i64, usize> = HashMap::new();
    let mut by_path: HashMap<String, usize> = HashMap::new();
    // Files that are no note; each becomes a node with the first link to it.
    let mut others: HashSet<String> = HashSet::new();
    let mut stmt = tx.prepare(
        "SELECT f.path, n.id, n.title FROM files f LEFT JOIN notes n ON n.path = f.path
         ORDER BY f.path",
    )?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let path: String = row.get(0)?;
        if is_hidden(&path) {
            continue;
        }
        let Some(id) = row.get::<_, Option<i64>>(1)? else {
            others.insert(path);
            continue;
        };
        by_id.insert(id, graph.nodes.len());
        by_path.insert(path.clone(), graph.nodes.len());
        graph.nodes.push(GraphNode {
            root: 0,
            path: Some(path),
            title: row.get(2)?,
            kind: NodeKind::Note,
            tags: Vec::new(),
        });
    }

    let mut stmt = tx.prepare("SELECT note_id, tag FROM tags ORDER BY rowid")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        if let Some(&i) = by_id.get(&row.get(0)?) {
            graph.nodes[i].tags.push(row.get(1)?);
        }
    }

    let mut unresolved: HashMap<String, usize> = HashMap::new();
    let mut seen: HashSet<[usize; 2]> = HashSet::new();
    let mut stmt = tx.prepare("SELECT source_id, target, resolved FROM links ORDER BY id")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        // A hidden note is no node, so its links are no edges.
        let Some(&source) = by_id.get(&row.get(0)?) else {
            continue;
        };
        let target = match row.get::<_, Option<String>>(2)? {
            Some(path) => match by_path.get(&path) {
                Some(&i) => i,
                None if others.contains(&path) => {
                    let i = graph.nodes.len();
                    graph.nodes.push(GraphNode {
                        root: 0,
                        title: file_name(&path).to_string(),
                        path: Some(path.clone()),
                        kind: NodeKind::Attachment,
                        tags: Vec::new(),
                    });
                    by_path.insert(path, i);
                    i
                }
                None => continue,
            },
            None => {
                let written: String = row.get(1)?;
                // A highlight file resolves to nothing: it is no link target.
                if written.is_empty() || names_hidden(&written) {
                    continue;
                }
                *unresolved.entry(written).or_insert_with_key(|written| {
                    graph.nodes.push(GraphNode {
                        root: 0,
                        path: None,
                        title: written.clone(),
                        kind: NodeKind::Unresolved,
                        tags: Vec::new(),
                    });
                    graph.nodes.len() - 1
                })
            }
        };
        if source != target && seen.insert([source, target]) {
            graph.edges.push([source, target]);
        }
    }
    Ok(graph)
}

/// Whether a written link target names a hidden file; `.` and `..` only walk the folders.
fn names_hidden(target: &str) -> bool {
    target
        .split('/')
        .any(|part| part.starts_with('.') && part != "." && part != "..")
}
