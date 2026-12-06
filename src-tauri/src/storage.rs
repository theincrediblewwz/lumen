//! 存储层：文件即数据（DESIGN.md §6）
//!
//! 目录布局：
//! ```text
//! <root>/index.json
//! <root>/<project_id>/project.json
//! <root>/<project_id>/<board_id>/board.json
//! <root>/<project_id>/<board_id>/docs/*.md
//! ```
//! 白板与它的 Markdown 同处一个文件夹，可整体复制 / 迁移 / 用 Git 管理。

use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub const FORMAT_VERSION: u32 = 1;

// ─────────────────────────── 数据模型 ───────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct IndexFile {
    pub version: u32,
    #[serde(default)]
    pub projects: Vec<ProjectMeta>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ProjectMeta {
    pub id: String,
    pub name: String,
    pub created_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct ProjectFile {
    pub version: u32,
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub boards: Vec<BoardMeta>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct BoardMeta {
    pub id: String,
    pub name: String,
    pub updated_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<BoardKind>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BoardKind {
    Markdown,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Viewport {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}

impl Default for Viewport {
    fn default() -> Self {
        Self { x: 0.0, y: 0.0, zoom: 1.0 }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DocRef {
    pub path: String, // 相对白板文件夹，保证整个根目录可移动
    pub title: String,
    #[serde(default)]
    pub bytes: Option<u64>,
    #[serde(rename = "imageDisplay", default, skip_serializing_if = "Option::is_none")]
    pub image_display: Option<ImageDisplay>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImageDisplay {
    pub width: f64,
    pub pixel_width: u32,
    pub pixel_height: u32,
    #[serde(default)]
    pub resized: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct BoardNode {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub summary: Option<String>,
    pub x: f64,
    pub y: f64,
    #[serde(default = "default_node_w")]
    pub w: f64,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub docs: Vec<DocRef>,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default, flatten)]
    pub extra: std::collections::BTreeMap<String, serde_json::Value>,
}

fn default_node_w() -> f64 {
    240.0
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct BoardEdge {
    pub id: String,
    pub from: String,
    pub to: String,
    pub directed: bool,
    #[serde(default)]
    pub label: Option<String>,
    pub created_at: String,
    #[serde(default, flatten)]
    pub extra: std::collections::BTreeMap<String, serde_json::Value>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct BoardFile {
    pub version: u32,
    pub id: String,
    pub name: String,
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub viewport: Viewport,
    #[serde(default)]
    pub nodes: Vec<BoardNode>,
    #[serde(default)]
    pub edges: Vec<BoardEdge>,
    #[serde(default, flatten)]
    pub extra: std::collections::BTreeMap<String, serde_json::Value>,
}

// ─────────────────────────── 基础工具 ───────────────────────────

pub fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

pub fn new_id(prefix: &str) -> String {
    let ns = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{}_{:x}{:x}", prefix, ns, n)
}

/// 白板/项目 id 会参与拼路径，必须挡住 `..`、路径分隔符等穿越写法。
pub fn safe_id(id: &str) -> Result<&str, String> {
    if id.is_empty()
        || id.len() > 128
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err(format!("非法的 id：{id}"));
    }
    Ok(id)
}

/// 原子写：先写临时文件并 fsync，再改名替换。
/// 断电/崩溃时不会留下半截 JSON（DESIGN §6.5）。
pub fn atomic_write(path: &Path, content: &str) -> Result<(), String> {
    crate::sync::atomic_bytes(path, content.as_bytes())
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let s = serde_json::to_string_pretty(value).map_err(|e| format!("序列化失败: {e}"))?;
    atomic_write(path, &s)
}

// ─────────────────────────── 路径 ───────────────────────────

pub fn index_path(root: &Path) -> PathBuf {
    root.join("index.json")
}
pub fn project_dir(root: &Path, project_id: &str) -> PathBuf {
    root.join(project_id)
}
pub fn project_file(root: &Path, project_id: &str) -> PathBuf {
    project_dir(root, project_id).join("project.json")
}
pub fn board_dir(root: &Path, project_id: &str, board_id: &str) -> PathBuf {
    project_dir(root, project_id).join(board_id)
}
pub fn board_file(root: &Path, project_id: &str, board_id: &str) -> PathBuf {
    board_dir(root, project_id, board_id).join("board.json")
}

// ─────────────────────────── 仓储操作 ───────────────────────────

pub fn ensure_storage(root: &Path) -> Result<(), String> {
    fs::create_dir_all(root).map_err(|e| format!("创建存储根目录失败: {e}"))?;
    let idx = index_path(root);
    if !idx.exists() {
        write_json(&idx, &IndexFile { version: FORMAT_VERSION, projects: vec![] })?;
    }
    Ok(())
}

pub fn read_index(root: &Path) -> Result<IndexFile, String> {
    let p = index_path(root);
    if !p.exists() {
        return Ok(IndexFile::default());
    }
    let s = fs::read_to_string(&p).map_err(|e| format!("读取 index.json 失败: {e}"))?;
    serde_json::from_str(&s).map_err(|e| format!("解析 index.json 失败: {e}"))
}

pub fn create_project(root: &Path, name: &str) -> Result<ProjectMeta, String> {
    let (meta, files) = prepare_project(root, name)?;
    crate::sync::transaction(root, files)?;
    Ok(meta)
}

pub(crate) fn prepare_project(
    root: &Path,
    name: &str,
) -> Result<(ProjectMeta, std::collections::BTreeMap<String, Vec<u8>>), String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("项目名不能为空".into());
    }
    let mut index = read_index(root)?;
    let (meta, pf) = new_project(&mut index, name);
    let bytes = |result: Result<Vec<u8>, serde_json::Error>| result.map_err(|e| e.to_string());
    let files = [
        ("index.json".into(), bytes(serde_json::to_vec_pretty(&index))?),
        (format!("{}/project.json", pf.id), bytes(serde_json::to_vec_pretty(&pf))?),
    ].into_iter().collect();
    Ok((meta, files))
}

pub(crate) fn new_project(index: &mut IndexFile, name: &str) -> (ProjectMeta, ProjectFile) {
    let id = new_id("p");
    let now = now_iso();
    let meta = ProjectMeta { id: id.clone(), name: name.into(), created_at: now.clone() };
    index.version = FORMAT_VERSION;
    index.projects.push(meta.clone());
    let project = ProjectFile {
        version: FORMAT_VERSION, id, name: name.into(), created_at: now.clone(),
        updated_at: now, boards: vec![],
    };
    (meta, project)
}

pub fn read_project(root: &Path, project_id: &str) -> Result<ProjectFile, String> {
    let p = project_file(root, safe_id(project_id)?);
    let s = fs::read_to_string(&p).map_err(|e| format!("读取 project.json 失败: {e}"))?;
    serde_json::from_str(&s).map_err(|e| format!("解析 project.json 失败: {e}"))
}

pub fn delete_project(root: &Path, project_id: &str) -> Result<(), String> {
    let pid = safe_id(project_id)?;
    let mut index = read_index(root)?;
    index.projects.retain(|p| p.id != pid);
    write_json(&index_path(root), &index)?;

    let dir = project_dir(root, pid);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("删除项目目录失败: {e}"))?;
    }
    Ok(())
}

pub fn create_board(root: &Path, project_id: &str, name: &str) -> Result<BoardMeta, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("白板名不能为空".into());
    }
    let pid = safe_id(project_id)?;
    let mut project = read_project(root, pid)?;

    let (meta, board) = new_board(&mut project, name);
    write_json(&project_file(root, pid), &project)?;
    write_json(&board_file(root, pid, &meta.id), &board)?;
    // 白板自带的文档目录
    fs::create_dir_all(board_dir(root, pid, &meta.id).join("docs"))
        .map_err(|e| format!("创建 docs 目录失败: {e}"))?;
    Ok(meta)
}

pub(crate) fn new_board(project: &mut ProjectFile, name: &str) -> (BoardMeta, BoardFile) {
    let id = new_id("b");
    let now = now_iso();
    let meta = BoardMeta { id: id.clone(), name: name.to_string(), updated_at: now.clone(), kind: None };

    project.boards.push(meta.clone());
    project.updated_at = now.clone();
    let board = BoardFile {
        extra: Default::default(),
        version: FORMAT_VERSION,
        id: id.clone(),
        name: name.to_string(),
        project_id: project.id.clone(),
        created_at: now.clone(),
        updated_at: now,
        viewport: Viewport::default(),
        nodes: vec![],
        edges: vec![],
    };
    (meta, board)
}

pub fn load_board(root: &Path, project_id: &str, board_id: &str) -> Result<BoardFile, String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    let p = board_file(root, pid, bid);
    let s = fs::read_to_string(&p).map_err(|e| format!("读取 board.json 失败: {e}"))?;
    let mut board: BoardFile = serde_json::from_str(&s).map_err(|e| format!("解析 board.json 失败: {e}"))?;
    board.extra.remove("_disk_revision");
    Ok(board)
}

pub fn save_board(root: &Path, board: &BoardFile) -> Result<(), String> {
    let pid = safe_id(&board.project_id)?;
    let bid = safe_id(&board.id)?;
    let mut board = board.clone();
    board.extra.remove("_disk_revision");
    board.version = FORMAT_VERSION;
    board.updated_at = now_iso();
    write_json(&board_file(root, pid, bid), &board)
}

pub fn delete_board(root: &Path, project_id: &str, board_id: &str) -> Result<(), String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    let mut project = read_project(root, pid)?;
    project.boards.retain(|b| b.id != bid);
    project.updated_at = now_iso();
    write_json(&project_file(root, pid), &project)?;

    let dir = board_dir(root, pid, bid);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("删除白板目录失败: {e}"))?;
    }
    Ok(())
}


pub fn rename_project(root: &Path, project_id: &str, name: &str) -> Result<ProjectMeta, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("项目名不能为空".into());
    }
    let pid = safe_id(project_id)?;

    // index.json 里的元信息
    let mut index = read_index(root)?;
    let meta = index
        .projects
        .iter_mut()
        .find(|p| p.id == pid)
        .ok_or_else(|| format!("项目不存在：{pid}"))?;
    meta.name = name.to_string();
    let updated = meta.clone();
    write_json(&index_path(root), &index)?;

    // project.json 里的名字
    let mut project = read_project(root, pid)?;
    project.name = name.to_string();
    project.updated_at = now_iso();
    write_json(&project_file(root, pid), &project)?;

    Ok(updated)
}

pub fn rename_board(
    root: &Path,
    project_id: &str,
    board_id: &str,
    name: &str,
) -> Result<BoardMeta, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("白板名不能为空".into());
    }
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;

    // project.json 的 boards[] 摘要
    let now = now_iso();
    let mut project = read_project(root, pid)?;
    let meta = project
        .boards
        .iter_mut()
        .find(|b| b.id == bid)
        .ok_or_else(|| format!("白板不存在：{bid}"))?;
    meta.name = name.to_string();
    meta.updated_at = now.clone();
    let updated = meta.clone();
    project.updated_at = now.clone();
    write_json(&project_file(root, pid), &project)?;

    // board.json 本体
    let mut board = load_board(root, pid, bid)?;
    board.name = name.to_string();
    board.updated_at = now;
    write_json(&board_file(root, pid, bid), &board)?;

    Ok(updated)
}

// ─────────────────────────── 文档（M4） ───────────────────────────

pub fn docs_dir(root: &Path, project_id: &str, board_id: &str) -> PathBuf {
    board_dir(root, project_id, board_id).join("docs")
}

/// 校验文档相对路径：只允许 docs/ 下的单层 .md 文件名，挡住穿越。
fn safe_doc_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() || name.len() > 200 {
        return Err("非法的文档名".into());
    }
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("文档名不能包含路径分隔符".into());
    }
    Ok(name.to_string())
}

/// 探测字节序列的编码并解码为 UTF-8 字符串（M4-7）。
/// 顺序：BOM(UTF-8/UTF-16) → 严格 UTF-8 → chardetng 猜测（GB18030 等回退）。
pub fn decode_text(bytes: &[u8]) -> String {
    // UTF-8 BOM
    if bytes.len() >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF {
        return String::from_utf8_lossy(&bytes[3..]).into_owned();
    }
    // UTF-16 LE / BE BOM
    if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
        let (cow, _, _) = encoding_rs::UTF_16LE.decode(&bytes[2..]);
        return cow.into_owned();
    }
    if bytes.len() >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF {
        let (cow, _, _) = encoding_rs::UTF_16BE.decode(&bytes[2..]);
        return cow.into_owned();
    }
    // 严格 UTF-8：无损即直接返回
    if let Ok(s) = std::str::from_utf8(bytes) {
        return s.to_string();
    }
    // 回退：用 chardetng 猜测（中文文档多为 GB18030），解码用猜到的编码
    let mut det = chardetng::EncodingDetector::new();
    det.feed(bytes, true);
    let enc = det.guess(None, true);
    let (cow, _, _) = enc.decode(bytes);
    cow.into_owned()
}

/// 列出白板 docs/ 目录下的 .md 文档（返回 DocRef，path 相对白板文件夹）。
pub fn list_docs(root: &Path, project_id: &str, board_id: &str) -> Result<Vec<DocRef>, String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    let dir = docs_dir(root, pid, bid);
    if !dir.exists() {
        return Ok(vec![]);
    }
    let mut out = vec![];
    for entry in fs::read_dir(&dir).map_err(|e| format!("读取 docs 目录失败: {e}"))? {
        let entry = entry.map_err(|e| format!("遍历 docs 失败: {e}"))?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
        if !ext.eq_ignore_ascii_case("md") && !ext.eq_ignore_ascii_case("markdown") {
            continue;
        }
        let fname = match path.file_name().and_then(|s| s.to_str()) {
            Some(n) => n.to_string(),
            None => continue,
        };
        let bytes = entry.metadata().ok().map(|m| m.len());
        let title = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&fname)
            .to_string();
        out.push(DocRef {
            path: format!("docs/{fname}"),
            title,
            bytes,
            image_display: None,
        });
    }
    out.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    Ok(out)
}

/// 导入一个文档：把源文件内容（已由前端读取为字节 / 或此处从磁盘读）复制进
/// 白板 docs/ 目录，重名时自动追加 -2 / -3。返回新建的 DocRef。
pub fn import_doc(
    root: &Path,
    project_id: &str,
    board_id: &str,
    src_path: &str,
) -> Result<DocRef, String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    let src = Path::new(src_path);
    let raw = fs::read(src).map_err(|e| format!("读取源文件失败: {e}"))?;
    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("文档")
        .to_string();
    let ext = src
        .extension()
        .and_then(|s| s.to_str())
        .filter(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
        .unwrap_or("md")
        .to_string();

    let dir = docs_dir(root, pid, bid);
    fs::create_dir_all(&dir).map_err(|e| format!("创建 docs 目录失败: {e}"))?;

    // 重名处理
    let mut fname = format!("{stem}.{ext}");
    let mut n = 2;
    while dir.join(&fname).exists() {
        fname = format!("{stem}-{n}.{ext}");
        n += 1;
    }

    // 统一以 UTF-8（无 BOM）落盘，避免后续再探测
    let text = decode_text(&raw);
    let dst = dir.join(&fname);
    atomic_write(&dst, &text)?;
    let bytes = fs::metadata(&dst).ok().map(|m| m.len());

    Ok(DocRef {
        path: format!("docs/{fname}"),
        title: stem,
        bytes,
        image_display: None,
    })
}

/// 从字节内容创建一个文档（拖放场景：前端读到内容/或粘贴）。
pub fn write_doc(
    root: &Path,
    project_id: &str,
    board_id: &str,
    title: &str,
    content: &str,
) -> Result<DocRef, String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    let stem = title.trim();
    let stem = if stem.is_empty() { "未命名" } else { stem };
    // A pasted title can contain line breaks, TeX and characters invalid on
    // another platform. Keep the full body, but always return a readable path.
    let mut safe_stem: String = stem
        .chars()
        .take(48)
        .map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '_' } else { c })
        .collect();
    safe_stem=safe_stem.trim_matches([' ','.']).to_owned();
    if safe_stem.is_empty(){safe_stem="未命名".into();}
    let base=safe_stem.split('.').next().unwrap_or("").to_ascii_uppercase();
    if matches!(base.as_str(),"CON"|"PRN"|"AUX"|"NUL") || (base.len()==4 && (base.starts_with("COM")||base.starts_with("LPT")) && matches!(base.as_bytes()[3],b'1'..=b'9')) {safe_stem=format!("note_{safe_stem}");}

    let dir = docs_dir(root, pid, bid);
    fs::create_dir_all(&dir).map_err(|e| format!("创建 docs 目录失败: {e}"))?;

    let mut fname = format!("{safe_stem}.md");
    let mut n = 2;
    while dir.join(&fname).exists() {
        fname = format!("{safe_stem}-{n}.md");
        n += 1;
    }
    let dst = dir.join(&fname);
    atomic_write(&dst, content)?;
    let bytes = fs::metadata(&dst).ok().map(|m| m.len());
    Ok(DocRef {
        path: format!("docs/{fname}"),
        title: safe_stem,
        bytes,
        image_display: None,
    })
}

/// 读取白板 docs/ 下某文档，返回 UTF-8 文本（自动编码探测）。
pub fn read_doc(
    root: &Path,
    project_id: &str,
    board_id: &str,
    rel_path: &str,
) -> Result<String, String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    let name = rel_path.strip_prefix("docs/").unwrap_or(rel_path);
    let name = safe_doc_name(name)?;
    let p = docs_dir(root, pid, bid).join(&name);
    let raw = fs::read(&p).map_err(|e| format!("读取文档失败: {e}"))?;
    Ok(decode_text(&raw))
}

/// 解析并校验白板 docs/ 下某文档的绝对路径（供"用系统程序打开"等使用）。
// ─────────────────────────── AI 对话历史（M5） ───────────────────────────
//
// 每块白板的对话历史长期保存在白板文件夹下的 chats.json（与 docs/ 同级），
// 随白板整体复制/迁移。前端拥有其 JSON 结构，这里只做原子读写字符串。

pub fn chats_file(root: &Path, project_id: &str, board_id: &str) -> PathBuf {
    board_dir(root, project_id, board_id).join("chats.json")
}

/// 读取某白板的对话历史原始 JSON 文本；不存在则返回空串（前端按空处理）。
pub fn read_chats(root: &Path, project_id: &str, board_id: &str) -> Result<String, String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    let p = chats_file(root, pid, bid);
    if !p.exists() {
        return Ok(String::new());
    }
    let raw=fs::read_to_string(&p).map_err(|e| format!("读取对话历史失败: {e}"))?;
    if raw.trim().is_empty() { return Err("原始对话文件为空，已保留，请先检查或恢复。".into()); }
    Ok(raw)
}

/// 原子写入某白板的对话历史 JSON 文本。
pub fn write_chats(
    root: &Path,
    project_id: &str,
    board_id: &str,
    content: &str,
) -> Result<(), String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    // 轻量校验：必须是合法 JSON，避免写坏文件
    serde_json::from_str::<serde_json::Value>(content)
        .map_err(|e| format!("对话历史不是合法 JSON: {e}"))?;
    atomic_write(&chats_file(root, pid, bid), content)
}

// ─────────────────────────── 导出（M6-7） ───────────────────────────

pub fn exports_dir(root: &Path, project_id: &str, board_id: &str) -> PathBuf {
    board_dir(root, project_id, board_id).join("exports")
}

/// 只允许安全的导出文件名（单层、无路径分隔、限定扩展名）。
fn safe_export_name(name: &str) -> Result<String, String> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains(':') || name.contains("..") || name.chars().any(|c|c.is_control()) {
        return Err("非法导出文件名".into());
    }
    let ok = name.ends_with(".md")
        || name.ends_with(".html")
        || name.ends_with(".svg")
        || name.ends_with(".png");
    if !ok {
        return Err("仅支持 .md/.html/.svg/.png 导出".into());
    }
    Ok(name.to_string())
}

/// 写入文本类导出（md/html/svg），返回写入文件的绝对路径。
pub fn export_text(
    root: &Path,
    project_id: &str,
    board_id: &str,
    filename: &str,
    content: &str,
) -> Result<String, String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    let name = safe_export_name(filename)?;
    let dir = crate::board_operations::checked_path(root,&format!("{pid}/{bid}/exports"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("创建导出目录失败: {e}"))?;
    let p = crate::board_operations::checked_path(root,&format!("{pid}/{bid}/exports/{name}"))?;
    atomic_write(&p, content)?;
    Ok(p.to_string_lossy().to_string())
}

/// 写入二进制导出（png），入参是 base64 字符串。返回写入文件的绝对路径。
pub fn export_binary_b64(
    root: &Path,
    project_id: &str,
    board_id: &str,
    filename: &str,
    b64: &str,
) -> Result<String, String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    let name = safe_export_name(filename)?;
    let bytes = b64_decode(b64)?;
    let dir = crate::board_operations::checked_path(root,&format!("{pid}/{bid}/exports"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("创建导出目录失败: {e}"))?;
    let p = crate::board_operations::checked_path(root,&format!("{pid}/{bid}/exports/{name}"))?;
    crate::sync::atomic_bytes(&p,&bytes)?;
    Ok(p.to_string_lossy().to_string())
}

/// 极简 base64 解码（标准字母表，忽略空白与末尾 '='），避免引入额外依赖。
fn b64_decode(s: &str) -> Result<Vec<u8>, String> {
    // 允许 data URL 前缀
    let s = s.rsplit(',').next().unwrap_or(s);
    let val = |c: u8| -> Option<u32> {
        match c {
            b'A'..=b'Z' => Some((c - b'A') as u32),
            b'a'..=b'z' => Some((c - b'a' + 26) as u32),
            b'0'..=b'9' => Some((c - b'0' + 52) as u32),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let mut buf = 0u32;
    let mut bits = 0u32;
    let mut out = Vec::with_capacity(s.len() / 4 * 3);
    for &c in s.as_bytes() {
        if c == b'=' || c.is_ascii_whitespace() {
            continue;
        }
        let v = val(c).ok_or("base64 含非法字符")?;
        buf = (buf << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    Ok(out)
}

// ─────────────────────────── 快照与恢复（M6-8，DESIGN §FR-8.4 / §存储布局） ───────────────────────────

/// 保留的最近快照份数（DESIGN §存储布局：最近 20 份）。
const SNAPSHOT_KEEP: usize = 20;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SnapshotMeta {
    /// 文件名，形如 `board.<ts>.json`，作为恢复时的句柄。
    pub file: String,
    /// 快照创建时间（RFC3339）。
    pub created_at: String,
    /// 节点数与连线数，便于用户辨认。
    pub nodes: usize,
    pub edges: usize,
    /// 文件字节数。
    pub bytes: u64,
    /// 是否为「恢复前自动保险」快照。
    #[serde(default)]
    pub auto_backup: bool,
}

/// 白板快照目录 `<board>/.snapshots/`。
pub fn snapshots_dir(root: &Path, project_id: &str, board_id: &str) -> PathBuf {
    board_dir(root, project_id, board_id).join(".snapshots")
}

/// 快照文件名里的时间戳片段：紧凑、可排序、文件系统安全。
fn snapshot_stamp() -> String {
    // 形如 20260908T104233Z-3f2a（毫秒级+计数器，避免同秒撞名）
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    static SNAP_COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = SNAP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let iso = Utc::now().format("%Y%m%dT%H%M%SZ");
    format!("{iso}-{ms:x}{n:x}")
}

/// 从 board.json 内容里数出节点/连线数。
fn count_nodes_edges(json: &str) -> (usize, usize) {
    match serde_json::from_str::<BoardFile>(json) {
        Ok(b) => (b.nodes.len(), b.edges.len()),
        Err(_) => (0, 0),
    }
}

/// 列出某白板的快照，按时间倒序（最新在前）。
pub fn list_snapshots(
    root: &Path,
    project_id: &str,
    board_id: &str,
) -> Result<Vec<SnapshotMeta>, String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    let dir = snapshots_dir(root, pid, bid);
    if !dir.exists() {
        return Ok(vec![]);
    }
    let mut out: Vec<SnapshotMeta> = Vec::new();
    let entries = fs::read_dir(&dir).map_err(|e| format!("读取快照目录失败: {e}"))?;
    for ent in entries.flatten() {
        let name = ent.file_name().to_string_lossy().to_string();
        if !(name.starts_with("board.") && name.ends_with(".json")) {
            continue;
        }
        let p = ent.path();
        let content = fs::read_to_string(&p).unwrap_or_default();
        let (nodes, edges) = count_nodes_edges(&content);
        let bytes = ent.metadata().map(|m| m.len()).unwrap_or(0);
        let created_at = serde_json::from_str::<BoardFile>(&content)
            .map(|b| b.updated_at)
            .unwrap_or_else(|_| now_iso());
        let auto_backup = name.contains(".backup.");
        out.push(SnapshotMeta { file: name, created_at, nodes, edges, bytes, auto_backup });
    }
    out.sort_by(|a, b| b.file.cmp(&a.file));
    Ok(out)
}

/// 只保留最近 SNAPSHOT_KEEP 份，删除更旧的。
fn prune_snapshots(dir: &Path) {
    let mut files: Vec<String> = match fs::read_dir(dir) {
        Ok(rd) => rd
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.starts_with("board.") && n.ends_with(".json"))
            .collect(),
        Err(_) => return,
    };
    files.sort_by(|a, b| b.cmp(a));
    for old in files.into_iter().skip(SNAPSHOT_KEEP) {
        let _ = fs::remove_file(dir.join(old));
    }
}

/// 为白板当前的 board.json 存一份快照。返回快照文件名（内容与最近一份相同或 board.json 不存在则返回 None）。
pub fn snapshot_board(
    root: &Path,
    project_id: &str,
    board_id: &str,
    backup: bool,
) -> Result<Option<String>, String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    let src = board_file(root, pid, bid);
    if !src.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&src).map_err(|e| format!("读取 board.json 失败: {e}"))?;

    let dir = snapshots_dir(root, pid, bid);
    fs::create_dir_all(&dir).map_err(|e| format!("创建快照目录失败: {e}"))?;

    if !backup {
        if let Some(latest) = list_snapshots(root, pid, bid)?.first() {
            let lp = dir.join(&latest.file);
            if let Ok(prev) = fs::read_to_string(&lp) {
                if prev == content {
                    return Ok(None);
                }
            }
        }
    }

    let stamp = snapshot_stamp();
    let fname = if backup {
        format!("board.{stamp}.backup.json")
    } else {
        format!("board.{stamp}.json")
    };
    atomic_write(&dir.join(&fname), &content)?;
    prune_snapshots(&dir);
    Ok(Some(fname))
}

/// 校验快照文件名（防路径穿越，限定命名模式）。
fn safe_snapshot_name(name: &str) -> Result<(), String> {
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("非法快照文件名".into());
    }
    if !(name.starts_with("board.") && name.ends_with(".json")) {
        return Err("非法快照文件名".into());
    }
    Ok(())
}

/// 从指定快照恢复白板：恢复前先给当前状态存一份保险快照，再覆盖 board.json。
pub fn restore_snapshot(
    root: &Path,
    project_id: &str,
    board_id: &str,
    file: &str,
) -> Result<BoardFile, String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    safe_snapshot_name(file)?;

    let snap_path = snapshots_dir(root, pid, bid).join(file);
    if !snap_path.exists() {
        return Err("快照不存在".into());
    }
    let snap_content =
        fs::read_to_string(&snap_path).map_err(|e| format!("读取快照失败: {e}"))?;
    let mut board: BoardFile =
        serde_json::from_str(&snap_content).map_err(|e| format!("快照内容损坏: {e}"))?;

    snapshot_board(root, pid, bid, true)?;

    board.id = bid.to_string();
    board.project_id = pid.to_string();
    board.version = FORMAT_VERSION;
    board.updated_at = now_iso();
    write_json(&board_file(root, pid, bid), &board)?;
    Ok(board)
}

/// 删除单个快照。
pub fn delete_snapshot(
    root: &Path,
    project_id: &str,
    board_id: &str,
    file: &str,
) -> Result<(), String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    safe_snapshot_name(file)?;
    let p = snapshots_dir(root, pid, bid).join(file);
    if p.exists() {
        fs::remove_file(&p).map_err(|e| format!("删除快照失败: {e}"))?;
    }
    Ok(())
}

// ─────────────────────────── 全局搜索（M6-6） ───────────────────────────

#[derive(Serialize, Clone, Debug)]
pub struct SearchHit {
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(rename = "projectName")]
    pub project_name: String,
    #[serde(rename = "boardId")]
    pub board_id: String,
    #[serde(rename = "boardName")]
    pub board_name: String,
    /// 命中类型：node_title / node_summary / doc_title / doc_content
    pub kind: String,
    /// 命中所在节点 id（若适用），供前端跳转白板并高亮
    #[serde(rename = "nodeId")]
    pub node_id: Option<String>,
    /// 命中所在文档相对路径（若适用），供前端打开阅读窗
    #[serde(rename = "docPath")]
    pub doc_path: Option<String>,
    /// 展示标题（节点标题 / 文档标题）
    pub title: String,
    /// 命中上下文片段（高亮词前后若干字符）
    pub snippet: String,
}

/// 在片段里定位（大小写不敏感）关键词，返回其前后 ctx 字符的上下文。
fn make_snippet(haystack: &str, needle_lower: &str, ctx: usize) -> Option<String> {
    let hay_lower = haystack.to_lowercase();
    let pos = hay_lower.find(needle_lower)?;
    // 按字符（非字节）截取，避免切断多字节 UTF-8
    let chars: Vec<char> = haystack.chars().collect();
    // 把字节位置换算成字符位置
    let char_pos = haystack[..pos].chars().count();
    let start = char_pos.saturating_sub(ctx);
    let end = (char_pos + needle_lower.chars().count() + ctx).min(chars.len());
    let mut s = String::new();
    if start > 0 {
        s.push('…');
    }
    s.extend(&chars[start..end]);
    if end < chars.len() {
        s.push('…');
    }
    // 折叠空白，单行展示
    Some(s.split_whitespace().collect::<Vec<_>>().join(" "))
}

/// 跨全部项目 / 白板做全文检索：节点标题、简介、文档标题、文档正文。
/// query 为空返回空结果；大小写不敏感；每类命中取首个匹配片段。
pub fn search_all(root: &Path, query: &str) -> Result<Vec<SearchHit>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(vec![]);
    }
    let ql = q.to_lowercase();
    let mut hits: Vec<SearchHit> = Vec::new();
    let index = read_index(root)?;

    for pm in &index.projects {
        let pf = match read_project(root, &pm.id) {
            Ok(pf) => pf,
            Err(_) => continue,
        };
        for bm in &pf.boards {
            let board = match load_board(root, &pm.id, &bm.id) {
                Ok(b) => b,
                Err(_) => continue,
            };
            let base = |kind: &str, node_id: Option<String>, doc_path: Option<String>, title: String, snippet: String| SearchHit {
                project_id: pm.id.clone(),
                project_name: pf.name.clone(),
                board_id: bm.id.clone(),
                board_name: board.name.clone(),
                kind: kind.to_string(),
                node_id,
                doc_path,
                title,
                snippet,
            };

            // 节点标题 / 简介
            for n in &board.nodes {
                if n.title.to_lowercase().contains(&ql) {
                    hits.push(base(
                        "node_title",
                        Some(n.id.clone()),
                        None,
                        n.title.clone(),
                        n.title.clone(),
                    ));
                }
                if let Some(sm) = &n.summary {
                    if sm.to_lowercase().contains(&ql) {
                        if let Some(sn) = make_snippet(sm, &ql, 40) {
                            hits.push(base(
                                "node_summary",
                                Some(n.id.clone()),
                                None,
                                n.title.clone(),
                                sn,
                            ));
                        }
                    }
                }
                // 关联文档：标题 + 正文
                for d in &n.docs {
                    if d.title.to_lowercase().contains(&ql) {
                        hits.push(base(
                            "doc_title",
                            Some(n.id.clone()),
                            Some(d.path.clone()),
                            d.title.clone(),
                            d.title.clone(),
                        ));
                    }
                    // 读正文（失败跳过，不阻塞整体检索）
                    if let Ok(payload) = crate::documents::read_payload(root, &pm.id, &bm.id, &d.path) {
                        let content=payload.markdown;
                        if content.to_lowercase().contains(&ql) {
                            if let Some(sn) = make_snippet(&content, &ql, 50) {
                                hits.push(base(
                                    "doc_content",
                                    Some(n.id.clone()),
                                    Some(d.path.clone()),
                                    d.title.clone(),
                                    sn,
                                ));
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(hits)
}

pub fn resolve_doc_path(
    root: &Path,
    project_id: &str,
    board_id: &str,
    rel_path: &str,
) -> Result<PathBuf, String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    let name = rel_path.strip_prefix("docs/").unwrap_or(rel_path);
    let name = safe_doc_name(name)?;
    let p = docs_dir(root, pid, bid).join(&name);
    if !p.exists() {
        return Err(format!("文件不存在：{}", p.display()));
    }
    Ok(p)
}

/// 删除白板 docs/ 下某文档。
pub fn delete_doc(
    root: &Path,
    project_id: &str,
    board_id: &str,
    rel_path: &str,
) -> Result<(), String> {
    let pid = safe_id(project_id)?;
    let bid = safe_id(board_id)?;
    let name = rel_path.strip_prefix("docs/").unwrap_or(rel_path);
    let name = safe_doc_name(name)?;
    let p = docs_dir(root, pid, bid).join(&name);
    if p.exists() {
        fs::remove_file(&p).map_err(|e| format!("删除文档失败: {e}"))?;
    }
    Ok(())
}

// ─────────────────────────── 单元测试 ───────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    #[test]fn export_names_and_reparse_paths_cannot_escape_exports(){
        for name in ["C:escape.md","file:stream.md","a\n.md","../a.md"]{assert!(safe_export_name(name).is_err());}
        let root=tmpdir("export_safe");let p=create_project(&root,"synthetic").unwrap();let b=create_board(&root,&p.id,"synthetic").unwrap();export_text(&root,&p.id,&b.id,"normal.md","# exported").unwrap();assert_eq!(fs::read(exports_dir(&root,&p.id,&b.id).join("normal.md")).unwrap(),b"# exported");
        #[cfg(unix)]{fs::remove_file(exports_dir(&root,&p.id,&b.id).join("normal.md")).unwrap();fs::remove_dir(exports_dir(&root,&p.id,&b.id)).unwrap();std::os::unix::fs::symlink(docs_dir(&root,&p.id,&b.id),exports_dir(&root,&p.id,&b.id)).unwrap();assert!(export_text(&root,&p.id,&b.id,"original.md","bad").is_err());assert!(export_binary_b64(&root,&p.id,&b.id,"original.png","YWJj").is_err());assert!(!docs_dir(&root,&p.id,&b.id).join("original.md").exists());}
        fs::remove_dir_all(root).unwrap();
    }

    fn tmpdir(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("lumen_test_{}_{}", tag, new_id("t")));
        fs::create_dir_all(&p).expect("创建临时目录");
        p
    }

    #[test]
    fn ensure_storage_creates_index() {
        let root = tmpdir("index");
        ensure_storage(&root).unwrap();
        let idx = index_path(&root);
        assert!(idx.exists(), "index.json 应被创建");
        let parsed = read_index(&root).unwrap();
        assert_eq!(parsed.version, FORMAT_VERSION);
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn board_transport_revision_is_not_persisted_and_business_extras_survive() {
        let root = tmpdir("transport_revision");
        ensure_storage(&root).unwrap();
        let p = create_project(&root, "P").unwrap();
        let b = create_board(&root, &p.id, "B").unwrap();
        let file = board_file(&root, &p.id, &b.id);
        let mut raw: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        raw["_disk_revision"] = serde_json::json!("legacy_transport");
        raw["_sync_content_policy"] = serde_json::json!({"mode":"summary"});
        raw["future_metadata"] = serde_json::json!({"user_owned":true});
        fs::write(&file, serde_json::to_vec(&raw).unwrap()).unwrap();
        let mut loaded = load_board(&root, &p.id, &b.id).unwrap();
        assert!(!loaded.extra.contains_key("_disk_revision"));
        loaded.extra.insert("_disk_revision".into(), serde_json::json!("frontend_transport"));
        save_board(&root, &loaded).unwrap();
        let saved: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        assert!(saved.get("_disk_revision").is_none());
        assert_eq!(saved["_sync_content_policy"], raw["_sync_content_policy"]);
        assert_eq!(saved["future_metadata"], raw["future_metadata"]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn project_and_board_layout() {
        let root = tmpdir("layout");
        ensure_storage(&root).unwrap();

        let project = create_project(&root, "扩散模型").unwrap();
        assert!(project_file(&root, &project.id).exists(), "project.json 应存在");

        let board = create_board(&root, &project.id, "数学基础").unwrap();
        assert!(board_file(&root, &project.id, &board.id).exists(), "board.json 应存在");
        assert!(
            board_dir(&root, &project.id, &board.id).join("docs").is_dir(),
            "白板应自带 docs 目录"
        );

        // 写进去的结构要能原样读回
        let loaded = load_board(&root, &project.id, &board.id).unwrap();
        assert_eq!(loaded.name, "数学基础");
        assert_eq!(loaded.project_id, project.id);
        assert!(loaded.nodes.is_empty());
        assert!((loaded.viewport.zoom - 1.0).abs() < f64::EPSILON);

        // 项目里应能看到这块白板
        let pf = read_project(&root, &project.id).unwrap();
        assert_eq!(pf.boards.len(), 1);

        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn save_board_persists_changes() {
        let root = tmpdir("save");
        ensure_storage(&root).unwrap();
        let project = create_project(&root, "P").unwrap();
        let board = create_board(&root, &project.id, "B").unwrap();

        let mut loaded = load_board(&root, &project.id, &board.id).unwrap();
        loaded.name = "改过的名字".to_string();
        loaded.nodes.push(BoardNode { extra: Default::default(),
            id: "n1".into(),
            title: "什么是 ELBO？".into(),
            summary: Some("变分下界的推导".into()),
            x: 240.0,
            y: 160.0,
            w: default_node_w(),
            color: None,
            docs: vec![
                DocRef {
                    path: "docs/n1-elbo.md".into(),
                    title: "GPT 回答".into(),
                    bytes: Some(1024),
                    image_display: None,
                },
                DocRef {
                    path: "docs/sticker_1a.md".into(),
                    title: "推导贴图".into(),
                    bytes: None,
                    image_display: Some(ImageDisplay {
                        width: 660.0,
                        pixel_width: 1200,
                        pixel_height: 600,
                        resized: true,
                    }),
                },
            ],
            created_at: now_iso(),
            updated_at: now_iso(),
        });
        save_board(&root, &loaded).unwrap();

        let reread = load_board(&root, &project.id, &board.id).unwrap();
        assert_eq!(reread.name, "改过的名字");
        assert_eq!(reread.nodes.len(), 1);
        assert_eq!(reread.nodes[0].title, "什么是 ELBO？");
        assert_eq!(reread.nodes[0].docs[0].path, "docs/n1-elbo.md");
        assert!(reread.nodes[0].docs[0].image_display.is_none());
        let display = reread.nodes[0].docs[1].image_display.as_ref().unwrap();
        assert_eq!((display.width, display.pixel_width, display.pixel_height), (660.0, 1200, 600));
        assert!(display.resized);

        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn atomic_write_overwrites_and_cleans_temp() {
        let root = tmpdir("atomic");
        let file = root.join("board.json");
        atomic_write(&file, r#"{"a":1}"#).unwrap();
        atomic_write(&file, r#"{"a":2}"#).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), r#"{"a":2}"#);
        assert!(!root.join("board.json.tmp").exists(), "临时文件应已被改名移走");
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn safe_id_blocks_path_traversal() {
        assert!(safe_id("p_abc123").is_ok());
        assert!(safe_id("b-1").is_ok());
        assert!(safe_id("../..").is_err(), "不能允许路径穿越");
        assert!(safe_id("a/b").is_err(), "不能允许路径分隔符");
        assert!(safe_id("..\\windows").is_err());
        assert!(safe_id("").is_err());
        assert!(safe_id(&"a".repeat(200)).is_err(), "超长 id 应被拒绝");
    }

    #[test]
    fn load_board_rejects_bad_id() {
        let root = tmpdir("badid");
        ensure_storage(&root).unwrap();
        assert!(load_board(&root, "../../etc", "b_1").is_err());
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn rename_project_updates_index_and_file() {
        let root = tmpdir("renproj");
        ensure_storage(&root).unwrap();
        let p = create_project(&root, "旧名").unwrap();

        let updated = rename_project(&root, &p.id, "新名").unwrap();
        assert_eq!(updated.name, "新名");

        // index.json 与 project.json 都要改到
        let idx = read_index(&root).unwrap();
        assert_eq!(idx.projects.iter().find(|x| x.id == p.id).unwrap().name, "新名");
        assert_eq!(read_project(&root, &p.id).unwrap().name, "新名");

        assert!(rename_project(&root, &p.id, "   ").is_err(), "空名应被拒绝");
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn rename_board_updates_summary_and_body() {
        let root = tmpdir("renboard");
        ensure_storage(&root).unwrap();
        let p = create_project(&root, "P").unwrap();
        let b = create_board(&root, &p.id, "旧板").unwrap();

        let updated = rename_board(&root, &p.id, &b.id, "新板").unwrap();
        assert_eq!(updated.name, "新板");

        // project.json 的 boards[] 摘要与 board.json 本体都要改到
        let pf = read_project(&root, &p.id).unwrap();
        assert_eq!(pf.boards.iter().find(|x| x.id == b.id).unwrap().name, "新板");
        assert_eq!(load_board(&root, &p.id, &b.id).unwrap().name, "新板");

        assert!(rename_board(&root, &p.id, "../x", "y").is_err(), "非法 id 应被拒绝");
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn decode_utf8_and_bom() {
        // 纯 UTF-8
        assert_eq!(decode_text("你好 world".as_bytes()), "你好 world");
        // 带 UTF-8 BOM
        let mut with_bom = vec![0xEF, 0xBB, 0xBF];
        with_bom.extend_from_slice("标题".as_bytes());
        assert_eq!(decode_text(&with_bom), "标题");
    }

    #[test]
    fn decode_gb18030_fallback() {
        // “中文” 的 GB18030 编码字节
        let (bytes, _, _) = encoding_rs::GB18030.encode("中文测试");
        let decoded = decode_text(&bytes);
        assert_eq!(decoded, "中文测试");
    }

    #[test]
    fn import_read_list_delete_doc() {
        let root = tmpdir("docs");
        ensure_storage(&root).unwrap();
        let p = create_project(&root, "P").unwrap();
        let b = create_board(&root, &p.id, "B").unwrap();

        // 从字节写入两篇同名文档，验证重名处理
        let d1 = write_doc(&root, &p.id, &b.id, "笔记", "# 一\n内容").unwrap();
        let d2 = write_doc(&root, &p.id, &b.id, "笔记", "# 二\n内容").unwrap();
        assert_eq!(d1.path, "docs/笔记.md");
        assert_eq!(d2.path, "docs/笔记-2.md");

        // 列出
        let list = list_docs(&root, &p.id, &b.id).unwrap();
        assert_eq!(list.len(), 2);

        // 读取内容
        let content = read_doc(&root, &p.id, &b.id, "docs/笔记.md").unwrap();
        assert!(content.contains("# 一"));

        // 路径穿越应被拒绝
        assert!(read_doc(&root, &p.id, &b.id, "../../etc/passwd").is_err());

        // 删除
        delete_doc(&root, &p.id, &b.id, "docs/笔记.md").unwrap();
        assert_eq!(list_docs(&root, &p.id, &b.id).unwrap().len(), 1);

        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn snapshot_create_list_restore_and_prune() {
        let root = tmpdir("snap");
        ensure_storage(&root).unwrap();
        let p = create_project(&root, "P").unwrap();
        let b = create_board(&root, &p.id, "B").unwrap();

        // 初次快照：有 board.json，应成功
        let f1 = snapshot_board(&root, &p.id, &b.id, false).unwrap();
        assert!(f1.is_some(), "首次应产生快照");
        assert_eq!(list_snapshots(&root, &p.id, &b.id).unwrap().len(), 1);

        // 内容未变，去重：不应产生新快照
        let dup = snapshot_board(&root, &p.id, &b.id, false).unwrap();
        assert!(dup.is_none(), "内容相同应去重");
        assert_eq!(list_snapshots(&root, &p.id, &b.id).unwrap().len(), 1);

        // 改动白板 -> 再快照应新增一份
        let mut loaded = load_board(&root, &p.id, &b.id).unwrap();
        loaded.nodes.push(BoardNode { extra: Default::default(),
            id: "n1".into(),
            title: "T".into(),
            summary: None,
            x: 1.0,
            y: 2.0,
            w: default_node_w(),
            color: None,
            docs: vec![],
            created_at: now_iso(),
            updated_at: now_iso(),
        });
        save_board(&root, &loaded).unwrap();
        let f2 = snapshot_board(&root, &p.id, &b.id, false).unwrap();
        assert!(f2.is_some());
        let list = list_snapshots(&root, &p.id, &b.id).unwrap();
        assert_eq!(list.len(), 2);
        // 最新在前，且带一个节点
        assert_eq!(list[0].nodes, 1);
        assert_eq!(list[1].nodes, 0);

        // 从最旧那份（0 节点）恢复
        let old_file = list[1].file.clone();
        let restored = restore_snapshot(&root, &p.id, &b.id, &old_file).unwrap();
        assert_eq!(restored.nodes.len(), 0, "应恢复到 0 节点");
        assert_eq!(restored.id, b.id);
        assert_eq!(restored.project_id, p.id);

        // 恢复会产生一份「恢复前保险」快照
        let after = list_snapshots(&root, &p.id, &b.id).unwrap();
        assert!(after.iter().any(|m| m.auto_backup), "应有恢复前保险快照");

        // 非法快照名被拒
        assert!(restore_snapshot(&root, &p.id, &b.id, "../../evil.json").is_err());
        assert!(delete_snapshot(&root, &p.id, &b.id, "board.x.txt").is_err());

        // 删除一份
        delete_snapshot(&root, &p.id, &b.id, &old_file).unwrap();
        assert!(!list_snapshots(&root, &p.id, &b.id).unwrap().iter().any(|m| m.file == old_file));

        fs::remove_dir_all(&root).ok();
    }
}
