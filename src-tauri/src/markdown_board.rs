//! A document board keeps its original and editable Markdown in the board snapshot.

use crate::{board_operations, commands, documents, storage, sync};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    fs,
    io::{Read, Write},
    path::Path,
};

const DOCUMENT_KEY: &str = "markdownDocument";
const HOME_PROJECT: &str = "Markdown 文档";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MarkdownDocument {
    version: u32,
    file_name: String,
    original: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    edited: Option<String>,
}

impl MarkdownDocument {
    pub(crate) fn from_source(file_name: String, original: String) -> Self {
        Self { version: 1, file_name, original, edited: None }
    }

    pub(crate) fn read(board: &storage::BoardFile) -> Result<Self, String> {
        let value = board
            .extra
            .get(DOCUMENT_KEY)
            .ok_or("请选择 Markdown 文档白板")?;
        let document: Self = serde_json::from_value(value.clone()).map_err(err)?;
        if document.version != 1 {
            return Err("暂不支持此文档白板版本".into());
        }
        Ok(document)
    }

    pub(crate) fn text(&self) -> &str {
        self.edited.as_deref().unwrap_or(&self.original)
    }

    pub(crate) fn file_name(&self) -> &str { &self.file_name }

    pub(crate) fn replace_text(mut self, updated: String, board: &mut storage::BoardFile) -> Result<(), String> {
        self.edited = (updated != self.original).then_some(updated);
        self.put(board)?;
        board.updated_at = storage::now_iso();
        Ok(())
    }

    fn put(self, board: &mut storage::BoardFile) -> Result<(), String> {
        board.extra.insert(
            DOCUMENT_KEY.into(),
            serde_json::to_value(self).map_err(err)?,
        );
        Ok(())
    }
}

pub(crate) fn kind(board: &storage::BoardFile) -> Option<storage::BoardKind> {
    board
        .extra
        .contains_key(DOCUMENT_KEY)
        .then_some(storage::BoardKind::Markdown)
}

pub(crate) fn validate(board: &storage::BoardFile) -> Result<(), String> {
    if let Some(document) = board.extra.get(DOCUMENT_KEY) {
        let valid_text = |text: &Value| {
            text.as_str()
                .is_some_and(|text| text.len() <= documents::LIMIT)
        };
        if document["version"].as_u64() != Some(1)
            || !document["fileName"].is_string()
            || !valid_text(&document["original"])
            || document
                .get("edited")
                .is_some_and(|text| !text.is_null() && !valid_text(text))
        {
            return Err("Markdown 文档白板的内容或版本无效，原件保留".into());
        }
    }
    Ok(())
}

pub(crate) fn ensure_graph(board: &storage::BoardFile) -> Result<(), String> {
    if kind(board).is_some() {
        return Err("请在文档白板内编辑章节".into());
    }
    Ok(())
}

fn err(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
}

fn read_source(path: &Path) -> Result<MarkdownDocument, String> {
    if !path.is_absolute() || !is_markdown(path) {
        return Err("请选择本地 Markdown 文件".into());
    }
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("文件名无效")?;
    if !fs::metadata(path).map_err(err)?.is_file() {
        return Err("请选择一个普通文件".into());
    }
    let file = fs::File::open(path).map_err(err)?;
    if !file.metadata().map_err(err)?.is_file() {
        return Err("请选择一个普通文件".into());
    }
    let mut bytes = Vec::new();
    file.take(documents::LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    if bytes.len() > documents::LIMIT {
        return Err("Markdown 文档超过 32 MiB".into());
    }
    let original =
        String::from_utf8(bytes).map_err(|_| "请将文件另存为 UTF-8 Markdown，原件保留")?;
    Ok(MarkdownDocument::from_source(file_name.into(), original))
}

fn import_at(
    root: &Path,
    project_id: Option<&str>,
    document: MarkdownDocument,
) -> Result<storage::BoardFile, String> {
    let (board, writes) = prepare_import(root, project_id, document, None)?;
    sync::transaction(root, writes)?;
    Ok(board)
}

pub(crate) fn prepare_import(
    root: &Path,
    project_id: Option<&str>,
    document: MarkdownDocument,
    transfer_id: Option<&str>,
) -> Result<(storage::BoardFile, BTreeMap<String, Vec<u8>>), String> {
    let mut index = storage::read_index(root)?;
    let mut writes = BTreeMap::new();
    let mut project = match project_id {
        Some(id) => {
            if !index.projects.iter().any(|p| p.id == id) {
                return Err("目标项目已不存在".into());
            }
            storage::read_project(root, id)?
        }
        None => {
            if let Some(existing) = index.projects.iter().find(|p| p.name == HOME_PROJECT) {
                storage::read_project(root, &existing.id)?
            } else {
                let (_, project) = storage::new_project(&mut index, HOME_PROJECT);
                writes.insert(
                    "index.json".into(),
                    serde_json::to_vec_pretty(&index).map_err(err)?,
                );
                project
            }
        }
    };
    let stem = Path::new(&document.file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .trim();
    let name = if stem.is_empty() {
        "Markdown 文档"
    } else {
        stem
    };
    let (_, mut board) = storage::new_board(&mut project, name);
    if let Some(meta) = project.boards.last_mut() {
        meta.kind = Some(storage::BoardKind::Markdown);
    }
    document.put(&mut board)?;
    if let Some(id) = transfer_id {
        board.extra.insert(crate::markdown_bridge::TRANSFER_KEY.into(), Value::String(id.into()));
    }
    writes.insert(
        format!("{}/project.json", project.id),
        serde_json::to_vec_pretty(&project).map_err(err)?,
    );
    writes.insert(
        format!("{}/{}/board.json", project.id, board.id),
        serde_json::to_vec_pretty(&board).map_err(err)?,
    );
    Ok((board, writes))
}

#[tauri::command]
pub async fn markdown_board_import(
    project_id: Option<String>,
    src_path: String,
    expected_scope: String,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let document = read_source(Path::new(&src_path))?;
        let _guard = sync::IO_LOCK.lock().map_err(err)?;
        let root = commands::root()?;
        board_operations::ensure_scope(&root, &expected_scope)?;
        let board = import_at(&root, project_id.as_deref(), document)?;
        commands::board_snapshot(&root, &board.project_id, &board.id)
    })
    .await
    .map_err(err)?
}

#[derive(Deserialize)]
pub struct TextEdit {
    start: usize,
    end: usize,
    replacement: String,
}

fn edit_at(
    root: &Path,
    project_id: &str,
    board_id: &str,
    expected_revision: &str,
    edit: TextEdit,
) -> Result<String, String> {
    let p = storage::safe_id(project_id)?;
    let b = storage::safe_id(board_id)?;
    board_operations::checked_path(root, &format!("{p}/{b}/board.json"))?;
    if sync::board_revision(root, p, b)? != expected_revision {
        return Err("文档已由另一个窗口或同步更新，当前章节草稿保留".into());
    }
    let mut board = storage::load_board(root, p, b)?;
    let document = MarkdownDocument::read(&board)?;
    let text = document.text();
    let previous = text
        .get(edit.start..edit.end)
        .ok_or("章节位置已失效，草稿保留")?;
    if previous == edit.replacement {
        return Ok(expected_revision.into());
    }
    if text.len() - previous.len() + edit.replacement.len() > documents::LIMIT {
        return Err("Markdown 文档超过 32 MiB，当前编辑保留".into());
    }
    let updated = format!(
        "{}{}{}",
        &text[..edit.start],
        edit.replacement,
        &text[edit.end..]
    );
    document.replace_text(updated, &mut board)?;
    sync::transaction(
        root,
        BTreeMap::from([(
            format!("{p}/{b}/board.json"),
            serde_json::to_vec_pretty(&board).map_err(err)?,
        )]),
    )?;
    sync::board_revision(root, p, b)
}

#[tauri::command]
pub async fn markdown_board_edit(
    project_id: String,
    board_id: String,
    expected_scope: String,
    expected_revision: String,
    edit: TextEdit,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = sync::IO_LOCK.lock().map_err(err)?;
        let root = commands::root()?;
        board_operations::ensure_scope(&root, &expected_scope)?;
        edit_at(&root, &project_id, &board_id, &expected_revision, edit)
    })
    .await
    .map_err(err)?
}

fn export_at(
    root: &Path,
    project_id: &str,
    board_id: &str,
    destination: &str,
) -> Result<(), String> {
    if !is_markdown(Path::new(destination)) {
        return Err("请选择 .md 或 .markdown 文件".into());
    }
    let target = board_operations::external_destination(root, destination)?;
    let p = storage::safe_id(project_id)?;
    let b = storage::safe_id(board_id)?;
    board_operations::checked_path(root, &format!("{p}/{b}/board.json"))?;
    let board = storage::load_board(root, p, b)?;
    let document = MarkdownDocument::read(&board)?;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists {
                "目标文件已存在，请换一个文件名".into()
            } else {
                err(error)
            }
        })?;
    let result = file
        .write_all(document.text().as_bytes())
        .and_then(|_| file.sync_all());
    drop(file);
    if let Err(error) = result {
        let _ = fs::remove_file(target);
        return Err(err(error));
    }
    Ok(())
}

#[tauri::command]
pub async fn markdown_board_export(
    project_id: String,
    board_id: String,
    destination: String,
    expected_scope: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = sync::IO_LOCK.lock().map_err(err)?;
        let root = commands::root()?;
        board_operations::ensure_scope(&root, &expected_scope)?;
        export_at(&root, &project_id, &board_id, &destination)
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let folder = std::env::temp_dir().join(storage::new_id("lumen_markdown_board"));
            fs::create_dir_all(&folder).unwrap();
            Self(folder.canonicalize().unwrap())
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn exact_import_section_edit_export_and_undo_keep_the_original() {
        let temp = Fixture::new();
        let root = temp.0.join("library");
        let source_path = temp.0.join("研究.md");
        let original =
            "\u{feff}导言\r\n\r\n# 方法\r\n工作原理\r\n## 公式\r\n$$x+y$$\r\n# 结论\r\n保留";
        fs::write(&source_path, original).unwrap();
        storage::ensure_storage(&root).unwrap();
        let board = import_at(&root, None, read_source(&source_path).unwrap()).unwrap();
        assert_eq!(board.name, "研究");
        let p = &board.project_id;
        let b = &board.id;
        assert_eq!(
            storage::read_project(&root, p).unwrap().boards[0].kind,
            Some(storage::BoardKind::Markdown)
        );
        let exported = temp.0.join("unedited.md");
        export_at(&root, p, b, exported.to_str().unwrap()).unwrap();
        assert_eq!(fs::read(&exported).unwrap(), original.as_bytes());
        assert!(export_at(&root, p, b, source_path.to_str().unwrap()).is_err());

        let revision = sync::board_revision(&root, p, b).unwrap();
        let start = original.find("工作原理").unwrap();
        let end = start + "工作原理".len();
        assert!(edit_at(
            &root,
            p,
            b,
            &revision,
            TextEdit {
                start: start + 1,
                end,
                replacement: "无效".into()
            }
        )
        .is_err());
        let next_revision = edit_at(
            &root,
            p,
            b,
            &revision,
            TextEdit {
                start,
                end,
                replacement: "新方法".into(),
            },
        )
        .unwrap();
        assert!(edit_at(
            &root,
            p,
            b,
            &revision,
            TextEdit {
                start,
                end,
                replacement: "陈旧并发修改".into()
            }
        )
        .is_err());
        assert!(ensure_graph(&storage::load_board(&root, p, b).unwrap()).is_err());
        let edited = temp.0.join("edited.md");
        export_at(&root, p, b, edited.to_str().unwrap()).unwrap();
        assert_eq!(
            fs::read(&edited).unwrap(),
            original.replace("工作原理", "新方法").as_bytes()
        );
        assert_eq!(fs::read(&source_path).unwrap(), original.as_bytes());
        let bytes = crate::portable_documents::export_at(&root, p, b).unwrap();
        let copy = crate::portable_documents::import_at(&root, p, &bytes).unwrap();
        let restored = MarkdownDocument::read(&copy).unwrap();
        assert_eq!(restored.original, original);
        assert_eq!(restored.text(), original.replace("工作原理", "新方法"));

        edit_at(
            &root,
            p,
            b,
            &next_revision,
            TextEdit {
                start,
                end: start + "新方法".len(),
                replacement: "工作原理".into(),
            },
        )
        .unwrap();
        assert!(
            MarkdownDocument::read(&storage::load_board(&root, p, b).unwrap())
                .unwrap()
                .edited
                .is_none()
        );
        assert_eq!(fs::read(&source_path).unwrap(), original.as_bytes());
    }

    #[test]
    fn sync_projection_keeps_local_document_boards_and_rejects_id_collisions() {
        let temp = Fixture::new();
        let root = temp.0.join("library");
        storage::ensure_storage(&root).unwrap();
        let document = MarkdownDocument {
            version: 1,
            file_name: "local.md".into(),
            original: "# Local".into(),
            edited: None,
        };
        let board = import_at(&root, None, document).unwrap();
        let p = &board.project_id;
        storage::create_board(&root, p, "远端可管理白板").unwrap();
        let before = fs::read(storage::board_file(&root, p, &board.id)).unwrap();
        let mut writes = BTreeMap::from([(
            "index.json".into(),
            br#"{"version":1,"projects":[]}"#.to_vec(),
        )]);
        crate::project_canvas::preserve_folders(&root, &mut writes).unwrap();
        sync::transaction(&root, writes).unwrap();
        assert_eq!(
            storage::read_project(&root, p).unwrap().boards[0].id,
            board.id
        );
        assert_eq!(storage::read_project(&root, p).unwrap().boards.len(), 1);
        assert_eq!(
            fs::read(storage::board_file(&root, p, &board.id)).unwrap(),
            before
        );

        let mut incoming = storage::read_project(&root, p).unwrap();
        incoming.boards.clear();
        let mut projection = BTreeMap::from([
            (
                "index.json".into(),
                fs::read(storage::index_path(&root)).unwrap(),
            ),
            (
                format!("{p}/project.json"),
                serde_json::to_vec(&incoming).unwrap(),
            ),
        ]);
        crate::project_canvas::preserve_folders(&root, &mut projection).unwrap();
        let merged: storage::ProjectFile =
            serde_json::from_slice(&projection[&format!("{p}/project.json")]).unwrap();
        assert_eq!(merged.boards[0].id, board.id);
        projection.insert(
            format!("{p}/{}/board.json", board.id),
            b"overwrite".to_vec(),
        );
        assert!(crate::project_canvas::preserve_folders(&root, &mut projection).is_err());
        assert_eq!(
            fs::read(storage::board_file(&root, p, &board.id)).unwrap(),
            before
        );
    }
}
