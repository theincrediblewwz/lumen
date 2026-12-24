//! Clone one node or the directed closure of a root. Allocate the entire ID map
//! before copying any edges, so joins, cycles and ink anchors remain local.
use super::*;
use crate::project_canvas::Position;
use serde_json::{json, Value};

fn members(graph: &BoardFile, root: &str, branch: bool) -> Result<BTreeSet<String>, String> {
    let mut next: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    let mut ids = BTreeSet::new();
    for node in &graph.nodes {
        if !ids.insert(node.id.as_str()) {
            return Err("原白板节点 ID 重复，无法安全复制".into());
        }
        let owner = node.extra.get("flowOwnerId").and_then(Value::as_str);
        if node.id == root && (owner.is_some() || (!branch && node.extra.contains_key("flow"))) {
            return Err("请用 copy_branch 从子流程的所属节点复制整个分支".into());
        }
        if let Some(owner) = owner {
            next.entry(owner).or_default().push(&node.id);
        }
    }
    if branch {
        for edge in graph.edges.iter().filter(|e| e.directed) {
            next.entry(&edge.from).or_default().push(&edge.to);
        }
    }
    let mut selected = BTreeSet::new();
    let mut stack = vec![root];
    while let Some(id) = stack.pop() {
        if !ids.contains(id) {
            return Err("分支内有已失效的节点，未复制".into());
        }
        if !selected.insert(id.to_owned()) {
            continue;
        }
        if let Some(children) = next.get(id) {
            stack.extend(children);
        }
    }
    Ok(selected)
}

impl Draft<'_> {
    pub(super) fn copy_tree(
        &mut self,
        alias: String,
        board: BoardRef,
        source_board: BoardRef,
        node_id: String,
        position: Option<Position>,
        branch: bool,
    ) -> Result<(), String> {
        let source = self.board_key(&source_board)?;
        let target = self.board_key(&board)?;
        let from = self.resolve(&node_id)?;
        let graph = &self.boards[&source].board;
        let selected = members(graph, &from, branch)?;
        let nodes = graph
            .nodes
            .iter()
            .filter(|n| selected.contains(&n.id))
            .cloned()
            .collect::<Vec<_>>();
        let mut edges = graph
            .edges
            .iter()
            .filter(|e| branch && selected.contains(&e.from) && selected.contains(&e.to))
            .cloned()
            .collect::<Vec<_>>();
        let outside = graph
            .edges
            .iter()
            .filter(|e| selected.contains(&e.from) != selected.contains(&e.to))
            .count();
        let ids = selected
            .iter()
            .map(|k| (k.clone(), storage::new_id("n")))
            .collect::<BTreeMap<_, _>>();
        let root = self.node(&source, &from)?;
        let root_location = self.node_trail(&source, root);
        let (dx, dy) = if let Some(pos) = position {
            pos.check()?;
            (pos.x - root.x, pos.y - root.y)
        } else {
            let bottom = self.boards[&target]
                .board
                .nodes
                .iter()
                .filter(|n| !n.extra.contains_key("flowOwnerId"))
                .map(|n| n.y + n.extra.get("h").and_then(Value::as_f64).unwrap_or(220.) + 96.)
                .fold(120., f64::max);
            let top = nodes
                .iter()
                .filter(|n| !n.extra.contains_key("flowOwnerId"))
                .map(|n| n.y)
                .fold(root.y, f64::min);
            (120. - root.x, bottom - top)
        };
        self.alias(&alias, &ids[&from])?;
        let destination = self.board_trail(&target);
        if branch {
            self.note("复制分支并保留来源", format!("{root_location} → {destination} · {} 个节点，{} 条内部连线，跳过 {outside} 条外部连线",nodes.len(),edges.len()));
        }
        let mut anchors = BTreeMap::new();
        for mut copy in nodes {
            let old = copy.id.clone();
            let question = question_path(&old);
            copy.id = ids[&old].clone();
            copy.created_at = storage::now_iso();
            copy.updated_at = copy.created_at.clone();
            let docs = std::mem::take(&mut copy.docs);
            // Do not copy device bindings, reminders or chat identities.
            copy.extra.retain(|key, _| {
                matches!(
                    key.as_str(),
                    "check"
                        | "done"
                        | "checklist"
                        | "marks"
                        | "appearance"
                        | "heatLabel"
                        | "sticker"
                        | "imageAspect"
                        | "h"
                        | "flow"
                        | "flowOwnerId"
                )
            });
            anchors.insert(
                old.clone(),
                crate::ai_node::renew_anchors(&mut copy, &question)?,
            );
            if let Some(flow) = copy.extra.get_mut("flow") {
                for step in flow["nodeIds"].as_array_mut().ok_or("子流程结构无效")? {
                    *step = json!(ids
                        .get(step.as_str().ok_or("子流程缺少节点 ID")?)
                        .ok_or("子流程成员与所属节点不符")?);
                }
            }
            if let Some(owner) = copy.extra.get_mut("flowOwnerId") {
                *owner = json!(ids
                    .get(owner.as_str().ok_or("子流程归属无效")?)
                    .ok_or("不能单独复制流程步骤")?);
            } else {
                copy.x += dx;
                copy.y += dy;
                Position {
                    x: copy.x,
                    y: copy.y,
                }
                .check()?;
            }
            let location = self.node_trail(&target, &copy);
            let id = copy.id.clone();
            self.board_mut(&target).nodes.push(copy);
            self.check_nodes.insert((target.clone(), id.clone()));
            if branch {
                self.note("复制节点", location);
            } else {
                self.note(
                    "复制节点并保留来源",
                    format!("{root_location} → {location}"),
                );
            }
            for doc in docs.iter().filter(|d| d.path != question) {
                self.apply_resource(Operation::AttachDocument {
                    board: board.clone(),
                    source_board: Some(source_board.clone()),
                    from_node_id: old.clone(),
                    to_node_id: id.clone(),
                    document_id: resources::doc_id(&doc.path),
                })?;
            }
            if let Some(tags) = self
                .layout
                .tags
                .assigned(&format!("{}/{}/{}", source.0, source.1, old))
                .cloned()
            {
                self.layout
                    .tags
                    .set(format!("{}/{}/{}", target.0, target.1, id), tags)?;
                self.layout_changed = true;
            }
        }
        for edge in &mut edges {
            if let Some(origin) = edge
                .extra
                .get_mut("origin")
                .filter(|value| !value.is_null())
            {
                let key = origin["key"].as_str().ok_or("连线缺少批注标识")?;
                origin["key"] = json!(anchors[&edge.from]
                    .get(key)
                    .ok_or("连线关联的批注已不存在")?);
            }
            if let Some(control) = edge
                .extra
                .get_mut("route")
                .and_then(|r| r.get_mut("control"))
                .filter(|v| !v.is_null())
            {
                let mut pos: Position =
                    serde_json::from_value(control.clone()).map_err(|_| "连线拐点无效")?;
                if !self
                    .node(&source, &edge.from)?
                    .extra
                    .contains_key("flowOwnerId")
                {
                    pos.x += dx;
                    pos.y += dy;
                    pos.check()?;
                }
                *control = json!(pos);
            }
            edge.id = storage::new_id("e");
            edge.created_at = storage::now_iso();
            edge.from = ids[&edge.from].clone();
            edge.to = ids[&edge.to].clone();
        }
        self.board_mut(&target).edges.extend(edges);
        Ok(())
    }
}
