use super::*;
use crate::{
    board_operations, documents,
    markdown_board::{self, MarkdownDocument},
    storage, sync,
};
use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
};

pub(super) const DIRECTORY: &str = ".lumen-markdown-bridge";

#[derive(Deserialize, Serialize)]
pub(super) struct Record {
    request_hash: String,
    project_id: String,
    board_id: String,
    pub(super) reply: Reply,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) last: Option<Confirmed>,
}

#[derive(Deserialize, Serialize)]
pub(super) struct Confirmed {
    hash: String,
    pub(super) comparison: Comparison,
}

pub(super) enum Outgoing {
    Confirmed(Comparison),
    Pending(Pending),
}

pub(super) struct Pending {
    root: PathBuf,
    path: String,
    pub(super) port: u16,
    pub(super) token: String,
    pub(super) request: ReturnRequest,
}

fn relative(transfer: &str, name: &str) -> String {
    format!("{DIRECTORY}/{transfer}/{name}")
}
fn record_path(transfer: &str) -> String {
    relative(transfer, "receipt.json")
}

pub(super) fn read<T: serde::de::DeserializeOwned>(
    root: &Path,
    path: &str,
) -> Result<Option<T>, String> {
    let path = board_operations::checked_path(root, path)?;
    match fs::read(path) {
        Ok(data) => serde_json::from_slice(&data)
            .map(Some)
            .map_err(|_| "联动记录无法读取".into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("联动记录无法读取".into()),
    }
}

pub(super) fn encode<T: Serialize>(value: &T) -> Result<Vec<u8>, String> {
    serde_json::to_vec(value).map_err(|_| "联动记录无法编码".into())
}

pub(super) fn hash<T: Serialize>(value: &T) -> Result<String, String> {
    Ok(documents::hash(&encode(value)?))
}

pub(super) fn private_directory(root: &Path, relative: &str) -> Result<(), BridgeError> {
    let path =
        board_operations::checked_path(root, relative).map_err(|_| BridgeError::storage())?;
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    match builder.create(&path) {
        Ok(_) => {}
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
        Err(_) => return Err(BridgeError::storage()),
    }
    let meta = fs::symlink_metadata(path).map_err(|_| BridgeError::storage())?;
    if !meta.is_dir() || meta.file_type().is_symlink() {
        return Err(BridgeError::storage());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o077 != 0 {
            return Err(BridgeError::storage());
        }
    }
    Ok(())
}

pub(super) fn receive(import: ImportRequest) -> Result<(IncomingBoard, bool), BridgeError> {
    let _lock = sync::IO_LOCK.lock().map_err(|_| BridgeError::storage())?;
    let root = commands::root().map_err(|_| {
        BridgeError::new(StatusCode::SERVICE_UNAVAILABLE, "请先在 Lumen 设置资料目录")
    })?;
    receive_at(&root, import)
}

pub(super) fn receive_at(
    root: &Path,
    mut import: ImportRequest,
) -> Result<(IncomingBoard, bool), BridgeError> {
    import.validate()?;
    let transfer = &import.transfer_id;
    let path = record_path(transfer);
    let scope = board_operations::scope(root).map_err(|_| BridgeError::storage())?;
    if let Some(record) = read::<Record>(root, &path).map_err(|_| BridgeError::storage())? {
        // Existing hashes include the original URL, while the current port can change on restart.
        import.reply.url = record.reply.url.clone();
        if record.request_hash != hash(&import).map_err(|_| BridgeError::storage())? {
            return Err(BridgeError::new(
                StatusCode::CONFLICT,
                "联动编号已用于另一份稿件或凭据",
            ));
        }
        let board = checked_board(root, &record.project_id, &record.board_id)
            .map_err(|_| BridgeError::new(StatusCode::CONFLICT, "这份联动稿件已从资料库移除"))?;
        if board
            .extra
            .get(TRANSFER_KEY)
            .and_then(serde_json::Value::as_str)
            != Some(transfer.as_str())
        {
            return Err(BridgeError::new(
                StatusCode::CONFLICT,
                "联动稿件与原发送记录不匹配",
            ));
        }
        return Ok((incoming(board, scope), false));
    }

    let digest = hash(&import).map_err(|_| BridgeError::storage())?;
    private_directory(root, DIRECTORY)?;
    private_directory(root, &format!("{DIRECTORY}/{transfer}"))?;
    let document = MarkdownDocument::from_source(import.document.name, import.document.text);
    let (board, mut writes) = markdown_board::prepare_import(root, None, document, Some(transfer))
        .map_err(|_| BridgeError::storage())?;
    let record = Record {
        request_hash: digest,
        project_id: board.project_id.clone(),
        board_id: board.id.clone(),
        reply: import.reply,
        last: None,
    };
    writes.insert(path, encode(&record).map_err(|_| BridgeError::storage())?);
    sync::transaction(root, writes).map_err(|_| BridgeError::storage())?;
    Ok((incoming(board, scope), true))
}

pub(super) fn incoming(board: storage::BoardFile, scope: String) -> IncomingBoard {
    IncomingBoard {
        target: BoardTarget {
            project_id: board.project_id,
            board_id: board.id,
            scope,
        },
        name: board.name,
        review_id: None,
    }
}

pub(super) fn checked_board(
    root: &Path,
    project: &str,
    board: &str,
) -> Result<storage::BoardFile, String> {
    let project = storage::safe_id(project)?;
    let board = storage::safe_id(board)?;
    if !storage::read_index(root)?
        .projects
        .iter()
        .any(|row| row.id == project)
        || !storage::read_project(root, project)?
            .boards
            .iter()
            .any(|row| row.id == board)
    {
        return Err("文档白板已不存在".into());
    }
    board_operations::checked_path(root, &format!("{project}/{board}/board.json"))?;
    storage::load_board(root, project, board)
}

pub(super) fn with_target<T>(
    target: &BoardTarget,
    work: impl FnOnce(&Path, storage::BoardFile, Option<(String, Record)>) -> Result<T, String>,
) -> Result<T, String> {
    let _lock = sync::IO_LOCK.lock().map_err(|_| "联动存储正在使用")?;
    let root = commands::root()?;
    board_operations::ensure_scope(&root, &target.scope)?;
    with_board_at(&root, &target.project_id, &target.board_id, work)
}

fn with_board_at<T>(
    root: &Path,
    project: &str,
    id: &str,
    work: impl FnOnce(&Path, storage::BoardFile, Option<(String, Record)>) -> Result<T, String>,
) -> Result<T, String> {
    let board = checked_board(root, project, id)?;
    let transfer = board
        .extra
        .get(TRANSFER_KEY)
        .and_then(serde_json::Value::as_str)
        .filter(|id| valid_id(id));
    let link = if let Some(transfer) = transfer {
        read::<Record>(root, &record_path(transfer))?
            .filter(|record| record.project_id == project && record.board_id == id)
            .map(|record| (transfer.to_owned(), record))
    } else {
        None
    };
    work(root, board, link)
}

fn newest_pending(root: &Path, transfer: &str) -> Result<Option<String>, String> {
    let folder = board_operations::checked_path(root, &format!("{DIRECTORY}/{transfer}"))?;
    let mut newest = None;
    for entry in fs::read_dir(folder).map_err(|_| "无法读取待确认稿件")? {
        let entry = entry.map_err(|_| "无法读取待确认稿件")?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        let Some(digest) = name
            .strip_prefix("pending-")
            .and_then(|name| name.strip_suffix(".json"))
        else {
            continue;
        };
        if digest.len() != 64
            || !digest.bytes().all(|b| b.is_ascii_hexdigit())
            || !entry.file_type().is_ok_and(|kind| kind.is_file())
        {
            continue;
        }
        let modified = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .map_err(|_| "无法读取待确认稿件")?;
        let item = (modified, name.to_owned());
        if newest.as_ref().is_none_or(|prior| item > *prior) {
            newest = Some(item);
        }
    }
    Ok(newest.map(|(_, name)| relative(transfer, &name)))
}

pub(super) fn status(root: &Path, link: Option<(String, Record)>) -> Result<LinkStatus, String> {
    let Some((transfer, record)) = link else {
        return Ok(LinkStatus {
            linked: false,
            pending: false,
            comparison: None,
        });
    };
    record.reply.validate().map_err(BridgeError::message)?;
    let comparison = record.last.map(|last| last.comparison);
    if let Some(last) = &comparison {
        last.recorded_port(&transfer)
            .map_err(BridgeError::message)?;
    }
    Ok(LinkStatus {
        linked: true,
        pending: newest_pending(root, &transfer)?.is_some(),
        comparison,
    })
}

pub(super) fn begin(target: &BoardTarget, retry: bool) -> Result<Outgoing, String> {
    with_target(target, |root, board, link| {
        begin_at(root, board, link, retry)
    })
}

pub(super) fn prepare_draft(
    target: &BoardTarget,
    reply_port: Option<u16>,
) -> Result<DraftRequest, String> {
    with_target(target, |root, board, _| {
        prepare_draft_at(root, &board, reply_port)
    })
}

fn prepare_draft_at(
    root: &Path,
    board: &storage::BoardFile,
    reply_port: Option<u16>,
) -> Result<DraftRequest, String> {
    let source = MarkdownDocument::read(board)?;
    let document = Document {
        name: markdown_name(source.file_name(), ".md"),
        text: source.text().into(),
    };
    document.validate().map_err(BridgeError::message)?;
    let directory = format!("{DIRECTORY}/outgoing");
    private_directory(root, DIRECTORY).map_err(BridgeError::message)?;
    private_directory(root, &directory).map_err(BridgeError::message)?;

    // Preserve existing transfer IDs so resending also upgrades drafts already open in TextCompare.
    let path = format!(
        "{directory}/{}.json",
        hash(&(&board.project_id, &board.id, &document))?
    );
    let transfer_id = match read::<String>(root, &path)? {
        Some(id) if valid_id(&id) => id,
        Some(_) => return Err("稿件发送编号无效".into()),
        None => {
            let id = new_uuid().map_err(BridgeError::message)?;
            let file = board_operations::checked_path(root, &path)?;
            sync::atomic_bytes(&file, &encode(&id)?)?;
            id
        }
    };
    let reply = reply_port
        .map(|port| review::bind(root, board, &transfer_id, &document, port))
        .transpose()?;
    Ok(DraftRequest {
        transfer_id,
        document,
        reply,
    })
}

fn begin_at(
    root: &Path,
    board: storage::BoardFile,
    link: Option<(String, Record)>,
    retry: bool,
) -> Result<Outgoing, String> {
    let (transfer, record) = link.ok_or("此稿件没有 TextCompare 往返记录")?;
    let port = record.reply.validate().map_err(BridgeError::message)?;
    let path = if retry {
        newest_pending(root, &transfer)?.ok_or("没有待确认的回传稿件")?
    } else {
        let source = MarkdownDocument::read(&board)?;
        let document = Document {
            name: markdown_name(source.file_name(), "-Lumen.md"),
            text: source.text().into(),
        };
        document.validate().map_err(BridgeError::message)?;
        let digest = hash(&document)?;
        let path = relative(&transfer, &format!("pending-{digest}.json"));
        if let Some(last) = &record.last {
            if last.hash == digest {
                last.comparison
                    .recorded_port(&transfer)
                    .map_err(BridgeError::message)?;
                return Ok(Outgoing::Confirmed(last.comparison.clone()));
            }
        }
        if read::<ReturnRequest>(root, &path)?.is_none() {
            let request = ReturnRequest {
                transfer_id: transfer.clone(),
                return_id: new_uuid().map_err(BridgeError::message)?,
                document,
            };
            let file = board_operations::checked_path(root, &path)?;
            sync::atomic_bytes(&file, &encode(&request)?)?;
        }
        path
    };
    let request = read::<ReturnRequest>(root, &path)?.ok_or("待回传稿件不存在")?;
    if request.transfer_id != transfer || !valid_id(&request.return_id) {
        return Err("待回传稿件编号无效".into());
    }
    request.document.validate().map_err(BridgeError::message)?;
    Ok(Outgoing::Pending(Pending {
        root: root.into(),
        path,
        port,
        token: record.reply.token,
        request,
    }))
}

fn markdown_name(file_name: &str, suffix: &str) -> String {
    let stem = file_name
        .rsplit_once('.')
        .map_or(file_name, |(stem, _)| stem);
    let mut remaining = 255 - suffix.len();
    let name: String = stem
        .chars()
        .take_while(|c| {
            let width = c.len_utf16();
            if width > remaining {
                return false;
            }
            remaining -= width;
            true
        })
        .collect();
    format!("{name}{suffix}")
}

pub(super) fn finish(
    pending: Pending,
    comparison: Comparison,
    delivered_port: u16,
) -> Result<Comparison, String> {
    let _lock = sync::IO_LOCK.lock().map_err(|_| "联动存储正在使用")?;
    finish_at(pending, comparison, delivered_port)
}

fn finish_at(
    pending: Pending,
    comparison: Comparison,
    delivered_port: u16,
) -> Result<Comparison, String> {
    let transfer = pending.request.transfer_id;
    let path = record_path(&transfer);
    let mut record: Record = read(&pending.root, &path)?.ok_or("原联动记录已不存在")?;
    let port = record.reply.validate().map_err(BridgeError::message)?;
    if record.reply.token != pending.token || port != pending.port {
        return Err("联动凭据已更改，回传确认未存储".into());
    }
    comparison
        .validate(delivered_port, &transfer, &pending.request.return_id)
        .map_err(BridgeError::message)?;
    record.last = Some(Confirmed {
        hash: hash(&pending.request.document)?,
        comparison: comparison.clone(),
    });
    sync::transaction_changes(
        &pending.root,
        BTreeMap::from([(path, Some(encode(&record)?)), (pending.path, None)]),
    )?;
    Ok(comparison)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ORIGINAL: &str = "\u{feff}# 基准\r\n\r\n## 方法\r\n$x^3$\r\n";

    struct Library(PathBuf);

    impl Library {
        fn new() -> Self {
            let root = std::env::temp_dir().join(storage::new_id("lumen-markdown-bridge"));
            storage::ensure_storage(&root).unwrap();
            Self(root.canonicalize().unwrap())
        }
    }

    impl Drop for Library {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn import(transfer: &str, text: &str) -> ImportRequest {
        ImportRequest {
            transfer_id: transfer.into(),
            document: Document {
                name: "试验.md".into(),
                text: text.into(),
            },
            reply: Reply {
                url: format!("http://127.0.0.1:4387{PATH}/return"),
                token: "A".repeat(43),
            },
        }
    }

    fn edit(root: &Path, target: &BoardTarget, text: &str) {
        let mut board = storage::load_board(root, &target.project_id, &target.board_id).unwrap();
        board.extra.get_mut("markdownDocument").unwrap()["edited"] = serde_json::json!(text);
        storage::save_board(root, &board).unwrap();
    }

    fn send_again(root: &Path, entry: &IncomingBoard, retry: bool) -> Outgoing {
        let target = &entry.target;
        with_board_at(
            root,
            &target.project_id,
            &target.board_id,
            |root, board, link| begin_at(root, board, link, retry),
        )
        .unwrap()
    }

    #[test]
    fn repeated_import_preserves_edits_and_portable_copy_has_no_link() {
        let Library(root) = &Library::new();
        let transfer = new_uuid().unwrap();
        let (entry, created) = receive_at(root, import(&transfer, ORIGINAL)).unwrap();
        assert!(created);
        let target = entry.target;
        let edited = ORIGINAL.replace("x^3", "x^4");
        let (project, board) = (&target.project_id, &target.board_id);
        edit(root, &target, &edited);

        let mut relocated = import(&transfer, ORIGINAL);
        relocated.reply.url = format!("http://127.0.0.1:52523{PATH}/return");
        let (repeat, created) = receive_at(root, relocated).unwrap();
        assert!(!created);
        assert_eq!(repeat.target.board_id, *board);
        assert_eq!(
            receive_at(root, import(&transfer, &edited))
                .err()
                .unwrap()
                .status,
            StatusCode::CONFLICT
        );

        let bytes = crate::portable_documents::export_at(root, project, board).unwrap();
        let copy = crate::portable_documents::import_at(root, project, &bytes).unwrap();
        assert_eq!(
            MarkdownDocument::read(&copy).unwrap().text().as_bytes(),
            edited.as_bytes()
        );
        assert!(!copy.extra.contains_key(TRANSFER_KEY));
        assert_eq!(
            storage::read_project(root, project).unwrap().boards.len(),
            2
        );
    }

    #[test]
    fn retry_uses_frozen_draft_and_next_edit_gets_a_new_return_id() {
        let Library(root) = &Library::new();
        let transfer = new_uuid().unwrap();
        let (entry, _) = receive_at(root, import(&transfer, ORIGINAL)).unwrap();
        let Outgoing::Pending(first) = send_again(root, &entry, false) else {
            panic!("expected a new send")
        };
        let first_id = first.request.return_id.clone();
        let edited = ORIGINAL.replace("x^3", "x^4");
        edit(root, &entry.target, &edited);
        let Outgoing::Pending(retry) = send_again(root, &entry, true) else {
            panic!("expected a retry")
        };
        assert_eq!(retry.request.return_id, first_id);
        assert_eq!(retry.request.document.text.as_bytes(), ORIGINAL.as_bytes());
        let comparison = Comparison {
            transfer_id: transfer.clone(),
            return_id: first_id.clone(),
            comparison_url: format!("http://127.0.0.1:52523/#lumen/{transfer}/{first_id}"),
            opened_in_desktop: true,
        };
        let mut wrong = comparison.clone();
        wrong.comparison_url = format!("http://127.0.0.1:4386/#lumen/{transfer}/{first_id}");
        assert!(finish_at(first, wrong, 52523).is_err());
        assert!(newest_pending(root, &transfer).unwrap().is_some());
        finish_at(retry, comparison, 52523).unwrap();
        assert!(newest_pending(root, &transfer).unwrap().is_none());

        edit(root, &entry.target, ORIGINAL);
        let Outgoing::Confirmed(confirmed) = send_again(root, &entry, false) else {
            panic!("expected the saved receipt")
        };
        assert_eq!(confirmed.return_id, first_id);
        assert_eq!(confirmed.recorded_port(&transfer).unwrap(), 52523);
        let reopened = confirmed.at_port(52524);
        assert_eq!(reopened.recorded_port(&transfer).unwrap(), 52524);
        assert!(!reopened.opened_in_desktop);
        edit(root, &entry.target, &edited);
        let Outgoing::Pending(next) = send_again(root, &entry, false) else {
            panic!("expected the revised draft")
        };
        assert_ne!(next.request.return_id, first_id);
        assert_eq!(next.request.document.name, "试验-Lumen.md");
        assert_eq!(next.request.document.text.as_bytes(), edited.as_bytes());
    }

    #[test]
    fn independent_markdown_board_sends_unchanged_bytes_and_reuses_the_draft_id() {
        let Library(root) = &Library::new();
        let source = MarkdownDocument::from_source("独立稿件.markdown".into(), ORIGINAL.into());
        let (board, writes) = markdown_board::prepare_import(root, None, source, None).unwrap();
        sync::transaction(root, writes).unwrap();
        let first = prepare_draft_at(root, &board, None).unwrap();
        let repeat = prepare_draft_at(root, &board, None).unwrap();
        assert!(valid_id(&first.transfer_id));
        assert_eq!(repeat.transfer_id, first.transfer_id);
        assert_eq!(repeat.document.name, "独立稿件.md");
        assert_eq!(repeat.document.text.as_bytes(), ORIGINAL.as_bytes());
        assert!(!board.extra.contains_key(TRANSFER_KEY));

        let entry = incoming(board, board_operations::scope(root).unwrap());
        let revised = ORIGINAL.replace("x^3", "x^5");
        edit(root, &entry.target, &revised);
        let board = checked_board(root, &entry.target.project_id, &entry.target.board_id).unwrap();
        let send = prepare_draft_at(root, &board, None).unwrap();
        assert_ne!(send.transfer_id, first.transfer_id);
        assert_eq!(send.document.text.as_bytes(), revised.as_bytes());
    }
}
