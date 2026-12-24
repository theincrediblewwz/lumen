//! Local chat has one fixed project/board. Model arguments never supply that authority.
use super::{operations::*, read::Query, *};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BoardGrant {
    pub board: BoardRef,
    pub grant_revision: u64,
    pub expected_revision: String,
}

pub(super) fn check_read(board: &BoardRef, query: &Query) -> Result<(), String> {
    match query {
        Query::Tags { .. } | Query::Covers { .. } => Ok(()),
        Query::BoardInfo { board: b }
        | Query::Nodes { board: b, .. }
        | Query::Edges { board: b, .. }
        | Query::NodeDetails { board: b, .. }
        | Query::Attachments { board: b, .. }
        | Query::Markdown { board: b, .. }
            if b == board =>
        {
            Ok(())
        }
        _ => Err("板内对话只能查阅当前白板".into()),
    }
}

pub(super) fn check_batch(board: &BoardRef, batch: &Batch) -> Result<(), String> {
    use Operation::*;
    let mut new_tags = BTreeSet::new();
    let mut used_tags = BTreeSet::new();
    for op in &batch.operations {
        let allowed = match op {
            UpdateBoard { board: b, .. }
            | CreateNode { board: b, .. }
            | EditNode { board: b, .. }
            | UpdateNode { board: b, .. }
            | RemoveNode { board: b, .. }
            | ConnectNodes { board: b, .. }
            | UpdateEdge { board: b, .. }
            | RemoveEdge { board: b, .. }
            | SetFlow { board: b, .. }
            | AddMarkdown { board: b, .. }
            | EditMarkdown { board: b, .. }
            | RenameDocument { board: b, .. }
            | DetachDocument { board: b, .. }
            | ReorderDocuments { board: b, .. }
            | ArrangeNodes { board: b, .. }
            | ReplaceSections { board: b, .. } => b == board,
            AttachDocument {
                board: b,
                source_board,
                ..
            } => b == board && source_board.as_ref().is_none_or(|s| s == board),
            CopyNode {
                board: b,
                source_board,
                ..
            }
            | CopyBranch {
                board: b,
                source_board,
                ..
            } => b == board && source_board == board,
            SetCover {
                target: Target::Board { board: b },
                ..
            }
            | SetPinned {
                target: Target::Board { board: b },
                ..
            } => b == board,
            AssignTags {
                target: Target::Board { board: b } | Target::Node { board: b, .. },
                add,
                ..
            } => {
                used_tags.extend(add.iter());
                b == board
            }
            CreateTag { key, .. } => new_tags.insert(key),
            _ => false,
        };
        if !allowed {
            return Err("方案包含项目、其他白板或超出当前白板权限的操作".into());
        }
    }
    if !new_tags.is_subset(&used_tags) {
        return Err("新标签必须在同一方案中分配到本板或本板节点".into());
    }
    Ok(())
}

impl BoardGrant {
    pub(super) fn check(&self, root: &Path, scope: &str) -> Result<(), String> {
        board_operations::authorize(
            root,
            &board_operations::policy_at(&crate::config::config_dir()?)?,
            scope,
            self.grant_revision,
        )?;
        if sync::board_revision(root, &self.board.project_id, &self.board.board_id)?
            != self.expected_revision
        {
            return Err("当前白板已更改，请重新核对后生成方案".into());
        }
        Ok(())
    }
}
