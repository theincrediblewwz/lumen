use super::{store, BoardTarget, BridgeError, Document, IncomingBoard, Reply, ReturnRequest, PATH};
use crate::{
    board_operations, commands, documents, markdown_board::MarkdownDocument, storage, sync,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use hyper::StatusCode;
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, io, path::Path};

#[derive(Deserialize, Serialize)]
struct SentDraft {
    project_id: String,
    board_id: String,
    token: String,
    base_hash: String,
}

#[derive(Deserialize, Serialize)]
struct ReturnedDraft {
    transfer_id: String,
    request_hash: String,
    base_hash: String,
    #[serde(flatten)]
    state: State,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
enum State {
    Pending { text: String },
    Resolved,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Review {
    id: String,
    current: String,
    text: String,
    conflict: bool,
}

pub(super) struct Received {
    pub created: bool,
    pub board: Option<IncomingBoard>,
}

fn sent_path(transfer: &str) -> String {
    format!("{}/outgoing/{transfer}.receipt.json", store::DIRECTORY)
}

fn board_directory(board_id: &str) -> String {
    format!("{}/reviews/{board_id}", store::DIRECTORY)
}

pub(super) fn bind(
    root: &Path,
    board: &storage::BoardFile,
    transfer: &str,
    document: &Document,
    port: u16,
) -> Result<Reply, String> {
    let path = sent_path(transfer);
    let link = if let Some(link) = store::read::<SentDraft>(root, &path)? {
        if link.board_id != board.id || link.project_id != board.project_id {
            return Err("回传绑定与原白板不匹配".into());
        }
        link
    } else {
        let mut secret = [0u8; 32];
        SystemRandom::new()
            .fill(&mut secret)
            .map_err(|_| "无法生成回传凭据")?;
        let link = SentDraft {
            project_id: board.project_id.clone(),
            board_id: board.id.clone(),
            token: URL_SAFE_NO_PAD.encode(secret),
            base_hash: documents::hash(document.text.as_bytes()),
        };
        sync::atomic_bytes(
            &board_operations::checked_path(root, &path)?,
            &store::encode(&link)?,
        )?;
        link
    };
    Ok(Reply {
        url: format!("http://127.0.0.1:{port}{PATH}/return"),
        token: link.token,
    })
}

pub(super) fn receive(request: ReturnRequest, token: &str) -> Result<Received, BridgeError> {
    let _guard = sync::IO_LOCK.lock().map_err(|_| BridgeError::storage())?;
    let root = commands::root().map_err(|_| {
        BridgeError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "请打开原白板所在的 Lumen 资料库",
        )
    })?;
    receive_at(&root, request, token)
}

fn receive_at(root: &Path, request: ReturnRequest, token: &str) -> Result<Received, BridgeError> {
    if !super::valid_id(&request.transfer_id) || !super::valid_id(&request.return_id) {
        return Err(BridgeError::invalid());
    }
    request.document.validate()?;
    let path = sent_path(&request.transfer_id);
    let link = store::read::<SentDraft>(root, &path)
        .map_err(|_| BridgeError::storage())?
        .ok_or(BridgeError::new(
            StatusCode::NOT_FOUND,
            "找不到原白板的发送记录，请打开原资料库",
        ))?;
    if documents::hash(token.as_bytes()) != documents::hash(link.token.as_bytes()) {
        return Err(BridgeError::new(
            StatusCode::FORBIDDEN,
            "回传凭据与原白板不匹配",
        ));
    }
    let board = store::checked_board(root, &link.project_id, &link.board_id)
        .map_err(|_| BridgeError::new(StatusCode::NOT_FOUND, "原文档白板已移动或移除"))?;
    let current = MarkdownDocument::read(&board).map_err(|_| BridgeError::invalid())?;
    let directory = board_directory(&board.id);
    let review_path = format!("{directory}/{}.json", request.return_id);
    let request_hash = store::hash(&request).map_err(|_| BridgeError::storage())?;
    let previous =
        store::read::<ReturnedDraft>(root, &review_path).map_err(|_| BridgeError::storage())?;
    if let Some(previous) = previous {
        if previous.request_hash != request_hash {
            return Err(BridgeError::new(
                StatusCode::CONFLICT,
                "回传编号已用于另一份稿件",
            ));
        }
        return received(
            root,
            board,
            request.return_id,
            false,
            matches!(previous.state, State::Pending { .. }),
        );
    }

    let pending = current.text() != request.document.text
        && documents::hash(request.document.text.as_bytes()) != link.base_hash;
    let review = ReturnedDraft {
        transfer_id: request.transfer_id,
        request_hash,
        base_hash: link.base_hash,
        state: if pending {
            State::Pending {
                text: request.document.text,
            }
        } else {
            State::Resolved
        },
    };
    store::private_directory(root, &format!("{}/reviews", store::DIRECTORY))?;
    store::private_directory(root, &directory)?;
    let file =
        board_operations::checked_path(root, &review_path).map_err(|_| BridgeError::storage())?;
    sync::atomic_bytes(
        &file,
        &store::encode(&review).map_err(|_| BridgeError::storage())?,
    )
    .map_err(|_| BridgeError::storage())?;
    received(root, board, request.return_id, true, pending)
}

fn received(
    root: &Path,
    board: storage::BoardFile,
    id: String,
    created: bool,
    pending: bool,
) -> Result<Received, BridgeError> {
    let board = if pending {
        let scope = board_operations::scope(root).map_err(|_| BridgeError::storage())?;
        let mut incoming = store::incoming(board, scope);
        incoming.review_id = Some(id);
        Some(incoming)
    } else {
        None
    };
    Ok(Received { created, board })
}

fn newest(root: &Path, directory: &str) -> Result<Vec<String>, String> {
    let path = board_operations::checked_path(root, directory)?;
    let rows = match fs::read_dir(path) {
        Ok(rows) => rows,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut entries = Vec::new();
    for row in rows {
        let row = row.map_err(|error| error.to_string())?;
        let file = row.file_name();
        let Some(id) = file
            .to_str()
            .and_then(|name| name.strip_suffix(".json"))
            .filter(|id| super::valid_id(id))
        else {
            continue;
        };
        if row.file_type().is_ok_and(|kind| kind.is_file()) {
            entries.push((
                row.metadata().and_then(|meta| meta.modified()).ok(),
                id.to_owned(),
            ));
        }
    }
    entries.sort_unstable_by(|a, b| b.cmp(a));
    Ok(entries.into_iter().map(|(_, id)| id).collect())
}

fn inspect(
    root: &Path,
    board: &storage::BoardFile,
    requested: Option<String>,
) -> Result<Option<Review>, String> {
    let directory = board_directory(&board.id);
    let ids = match requested {
        Some(id) if super::valid_id(&id) => {
            let mut ids = newest(root, &directory)?;
            ids.retain(|row| row != &id);
            ids.insert(0, id);
            ids
        }
        Some(_) => return Err("回传编号无效".into()),
        None => newest(root, &directory)?,
    };
    for id in ids {
        let draft = store::read::<ReturnedDraft>(root, &format!("{directory}/{id}.json"))?;
        if let Some(ReturnedDraft {
            base_hash,
            state: State::Pending { text },
            ..
        }) = draft
        {
            let current = MarkdownDocument::read(board)?.text().to_owned();
            let conflict = documents::hash(current.as_bytes()) != base_hash && current != text;
            return Ok(Some(Review {
                id,
                current,
                text,
                conflict,
            }));
        }
    }
    Ok(None)
}

fn resolve(
    root: &Path,
    mut board: storage::BoardFile,
    id: &str,
    expected_revision: Option<&str>,
) -> Result<Option<String>, String> {
    if !super::valid_id(id) {
        return Err("回传编号无效".into());
    }
    let path = format!("{}/{id}.json", board_directory(&board.id));
    let mut draft = store::read::<ReturnedDraft>(root, &path)?.ok_or("回传稿件已不存在")?;
    let State::Pending { text } = std::mem::replace(&mut draft.state, State::Resolved) else {
        return Err("这份回传已经处理，请重新查看待审稿件".into());
    };
    let mut writes = BTreeMap::from([(path, store::encode(&draft)?)]);
    if let Some(expected_revision) = expected_revision {
        let document = MarkdownDocument::read(&board)?;
        if sync::board_revision(root, &board.project_id, &board.id)? != expected_revision {
            return Err(
                "原白板在审阅后又发生修改，请重新打开白板查看差异。两份稿件都已保留。".into(),
            );
        }
        if documents::hash(document.text().as_bytes()) != draft.base_hash && document.text() != text
        {
            return Err("原白板和 TextCompare 都改过正文，两份稿件均已保留".into());
        }
        if document.text() != text {
            let sent_path = sent_path(&draft.transfer_id);
            let mut link =
                store::read::<SentDraft>(root, &sent_path)?.ok_or("原稿发送记录已不存在")?;
            if link.board_id != board.id || link.project_id != board.project_id {
                return Err("回传目标白板不匹配".into());
            }
            link.base_hash = documents::hash(text.as_bytes());
            storage::snapshot_board(root, &board.project_id, &board.id, true)?;
            document.replace_text(text, &mut board)?;
            writes.insert(sent_path, store::encode(&link)?);
            writes.insert(
                format!("{}/{}/board.json", board.project_id, board.id),
                serde_json::to_vec_pretty(&board).map_err(|error| error.to_string())?,
            );
        }
    }
    sync::transaction(root, writes)?;
    expected_revision
        .map(|_| sync::board_revision(root, &board.project_id, &board.id))
        .transpose()
}

#[tauri::command]
pub(crate) async fn markdown_bridge_review(
    target: BoardTarget,
    review_id: Option<String>,
) -> Result<Option<Review>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        store::with_target(&target, |root, board, _| inspect(root, &board, review_id))
    })
    .await
    .map_err(|_| "无法读取待审稿件")?
}

#[tauri::command]
pub(crate) async fn markdown_bridge_apply_review(
    target: BoardTarget,
    review_id: String,
    expected_revision: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        store::with_target(&target, |root, board, _| {
            resolve(root, board, &review_id, Some(&expected_revision))?
                .ok_or("未能保存正文更新".into())
        })
    })
    .await
    .map_err(|_| "无法更新原白板")?
}

#[tauri::command]
pub(crate) async fn markdown_bridge_ignore_review(
    target: BoardTarget,
    review_id: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        store::with_target(&target, |root, board, _| {
            resolve(root, board, &review_id, None).map(|_| ())
        })
    })
    .await
    .map_err(|_| "无法处理待审稿件")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    const ORIGINAL: &str = "\u{feff}# 原稿\r\n\r\n## 研究\r\n$x^2$\r\n";
    const ADJUSTED: &str = "\u{feff}# 原稿\r\n\r\n## 研究\r\n$x^3$\r\n";

    struct Library(PathBuf);

    impl Drop for Library {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn fixture() -> (Library, storage::BoardFile, ReturnRequest, Reply) {
        let library = Library(std::env::temp_dir().join(storage::new_id("lumen_review")));
        storage::ensure_storage(&library.0).unwrap();
        let (board, writes) = crate::markdown_board::prepare_import(
            &library.0,
            None,
            MarkdownDocument::from_source("研究.md".into(), ORIGINAL.into()),
            None,
        )
        .unwrap();
        sync::transaction(&library.0, writes).unwrap();
        store::private_directory(&library.0, store::DIRECTORY).unwrap();
        store::private_directory(&library.0, &format!("{}/outgoing", store::DIRECTORY)).unwrap();
        let transfer_id = super::super::new_uuid().unwrap();
        let reply = bind(
            &library.0,
            &board,
            &transfer_id,
            &Document {
                name: "研究.md".into(),
                text: ORIGINAL.into(),
            },
            4388,
        )
        .unwrap();
        let request = ReturnRequest {
            transfer_id,
            return_id: super::super::new_uuid().unwrap(),
            document: Document {
                name: "编辑后的研究.md".into(),
                text: ADJUSTED.into(),
            },
        };
        (library, board, request, reply)
    }

    #[test]
    fn return_is_staged_until_approval_and_retry_cannot_reapply() {
        let (library, board, request, reply) = fixture();
        let root = &library.0;
        let original_id = board.id.clone();
        let board_file = storage::board_file(root, &board.project_id, &original_id);
        let before = fs::read(&board_file).unwrap();
        assert_eq!(
            receive_at(root, request.clone(), "wrong")
                .err()
                .unwrap()
                .status,
            StatusCode::FORBIDDEN
        );
        let staged = receive_at(root, request.clone(), &reply.token).unwrap();
        assert!(staged.created);
        let incoming = staged.board.unwrap();
        assert_eq!(incoming.target.board_id, original_id);
        assert_eq!(
            incoming.review_id.as_deref(),
            Some(request.return_id.as_str())
        );
        assert_eq!(fs::read(&board_file).unwrap(), before);
        let pending = inspect(root, &board, None).unwrap().unwrap();
        assert!(!pending.conflict);
        assert_eq!(pending.current, ORIGINAL);
        assert_eq!(pending.text, ADJUSTED);
        let prior = sync::board_revision(root, &board.project_id, &board.id).unwrap();
        let revision = resolve(root, board.clone(), &request.return_id, Some(&prior))
            .unwrap()
            .unwrap();
        assert_ne!(revision, prior);
        let updated = storage::load_board(root, &board.project_id, &board.id).unwrap();
        assert_eq!(MarkdownDocument::read(&updated).unwrap().text(), ADJUSTED);
        assert_eq!(updated.name, board.name);
        assert!(storage::list_snapshots(root, &board.project_id, &board.id)
            .unwrap()
            .iter()
            .any(|snapshot| snapshot.file.ends_with(".backup.json")));
        let repeat = receive_at(root, request, &reply.token).unwrap();
        assert!(!repeat.created && repeat.board.is_none());
        assert!(inspect(root, &updated, None).unwrap().is_none());
    }

    #[test]
    fn a_later_local_edit_marks_the_same_review_conflicted_and_keeps_both_texts() {
        let (library, mut board, request, reply) = fixture();
        let root = &library.0;
        receive_at(root, request.clone(), &reply.token).unwrap();
        MarkdownDocument::read(&board)
            .unwrap()
            .replace_text(ORIGINAL.replace("x^2", "x^4"), &mut board)
            .unwrap();
        storage::save_board(root, &board).unwrap();
        let pending = inspect(root, &board, None).unwrap().unwrap();
        assert!(pending.conflict);
        let latest = sync::board_revision(root, &board.project_id, &board.id).unwrap();
        assert!(resolve(root, board.clone(), &request.return_id, Some(&latest)).is_err());
        let after = storage::load_board(root, &board.project_id, &board.id).unwrap();
        assert_eq!(
            MarkdownDocument::read(&after).unwrap().text(),
            pending.current
        );
        assert_eq!(inspect(root, &after, None).unwrap().unwrap().text, ADJUSTED);
    }
}
