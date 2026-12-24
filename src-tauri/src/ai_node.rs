//! One edit vocabulary for board transactions and workspace proposals.
//! Never deserialize a model-supplied BoardNode, document path or image payload.
use crate::{
    documents,
    storage::{self, BoardEdge, BoardFile, BoardNode},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;

type Res<T> = Result<T, String>;
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RowAction {
    Insert,
    Update,
    Remove,
    Move,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ColumnAction {
    Insert,
    Update,
    Remove,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageRef {
    node_id: String,
    doc_index: usize,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Edit {
    Card {
        title: Option<String>,
        width: Option<f64>,
        height: Option<f64>,
    },
    Task {
        enabled: Option<bool>,
        done: Option<bool>,
    },
    Appearance {
        font_family: Option<String>,
        font_size: Option<u32>,
        background_color: Option<String>,
        background_effect: Option<String>,
        list_style: Option<u8>,
        #[serde(skip_serializing_if = "Option::is_none")]
        task_style: Option<String>,
        reset: Option<bool>,
    },
    HeatLabel {
        name: String,
        color: Option<String>,
        font_size: Option<u32>,
    },
    CreateList {
        headers: Option<Vec<String>>,
        widths: Option<Vec<u32>>,
        rows: Option<Vec<Vec<String>>>,
        #[serde(skip_serializing_if = "Option::is_none")]
        row_keys: Option<Vec<String>>,
    },
    Row {
        action: RowAction,
        row_id: Option<String>,
        index: Option<usize>,
        cells: Option<Vec<String>>,
        height: Option<u32>,
        done: Option<bool>,
    },
    Column {
        action: ColumnAction,
        column: usize,
        name: Option<String>,
        width: Option<u32>,
    },
    Cell {
        row_id: String,
        column: usize,
        text: Option<String>,
        hot: Option<bool>,
        image: Option<ImageRef>,
        clear_image: Option<bool>,
    },
    Annotate {
        quote: String,
        occurrence: Option<usize>,
        row_id: Option<String>,
        column: Option<usize>,
        source: Option<String>,
        doc_index: Option<usize>,
        wide: Option<bool>,
        color: Option<String>,
        connect_to: Option<String>,
        label: Option<String>,
    },
    InkStroke {
        points: Vec<[f64; 2]>,
        color: Option<String>,
        wide: Option<bool>,
        connect_to: Option<String>,
        label: Option<String>,
    },
    Mark {
        mark_id: String,
        color: Option<String>,
        wide: Option<bool>,
        connect_to: Option<String>,
        label: Option<String>,
        remove: Option<bool>,
    },
}
/// Row keys live for one transaction only. A row move must not change the target.
#[derive(Default)]
pub(crate) struct RowBindings {
    lists: std::collections::BTreeMap<
        (String, String, String),
        std::collections::BTreeMap<String, String>,
    >,
}

impl RowBindings {
    fn key(board: &BoardFile, node: &str) -> (String, String, String) {
        (board.project_id.clone(), board.id.clone(), node.to_owned())
    }

    pub fn resolve(&self, board: &BoardFile, node: &str, edit: &mut Edit) -> Res<()> {
        let row = match edit {
            Edit::Row {
                row_id: Some(r), ..
            }
            | Edit::Annotate {
                row_id: Some(r), ..
            }
            | Edit::Cell { row_id: r, .. } => r,
            _ => return Ok(()),
        };
        if row.starts_with('@') {
            *row = self
                .lists
                .get(&Self::key(board, node))
                .and_then(|keys| keys.get(row))
                .ok_or("该清单没有这个批内行引用，请核对 rowKeys")?
                .clone();
        }
        Ok(())
    }

    pub fn bind(&mut self, board: &BoardFile, node: &str, edit: &Edit) -> Res<()> {
        let Edit::CreateList {
            row_keys: Some(keys),
            rows,
            ..
        } = edit
        else {
            return Ok(());
        };
        let created = board
            .nodes
            .iter()
            .find(|n| n.id == node)
            .and_then(|n| n.extra.get("checklist"))
            .and_then(|list| list["rows"].as_array())
            .ok_or("无法读取新建的清单")?;
        valid(
            created.len() == keys.len() && rows.as_ref().is_some_and(|r| r.len() == keys.len()),
            "rowKeys 必须与 rows 逐行对应",
        )?;
        let mut bindings = std::collections::BTreeMap::new();
        for (key, row) in keys.iter().zip(created) {
            storage::safe_id(key.strip_prefix('@').ok_or("批内行引用必须以 @ 开头")?)?;
            let id = row["id"].as_str().ok_or("缺少清单行 ID")?;
            valid(
                bindings.insert(key.clone(), id.to_owned()).is_none(),
                "同一清单的 rowKeys 不能重复",
            )?;
        }
        self.lists.insert(Self::key(board, node), bindings);
        Ok(())
    }
}

impl Edit {
    pub fn resolve(&mut self, resolve: impl Fn(&str) -> Res<String>) -> Res<()> {
        match self {
            Self::Annotate {
                connect_to: Some(id),
                ..
            }
            | Self::Mark {
                connect_to: Some(id),
                ..
            }
            | Self::InkStroke {
                connect_to: Some(id),
                ..
            } => *id = resolve(id)?,
            Self::Cell {
                image: Some(image), ..
            } => image.node_id = resolve(&image.node_id)?,
            _ => {}
        }
        Ok(())
    }
    pub fn removes(&self) -> bool {
        matches!(
            self,
            Self::Row {
                action: RowAction::Remove,
                ..
            } | Self::Column {
                action: ColumnAction::Remove,
                ..
            } | Self::Cell {
                clear_image: Some(true),
                ..
            } | Self::Mark {
                remove: Some(true),
                ..
            }
        )
    }
}
fn valid(ok: bool, message: &str) -> Res<()> {
    if ok {
        Ok(())
    } else {
        Err(message.into())
    }
}
fn string(s: &str, max: usize) -> Res<&str> {
    valid(
        !s.contains('\0') && s.chars().count() <= max,
        "文字过长或包含无效字符",
    )?;
    Ok(s)
}
fn rgb(s: &str) -> Res<&str> {
    valid(
        s.len() == 7 && s.starts_with('#') && s.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit),
        "颜色须为 #RRGGBB",
    )?;
    Ok(s)
}
fn width(v: u32) -> Res<u32> {
    valid((48..=1600).contains(&v), "列宽应在 48 到 1600 之间")?;
    Ok(v)
}
fn row_at(l: &Value, id: &str) -> Res<usize> {
    l["rows"]
        .as_array()
        .and_then(|rows| rows.iter().position(|r| r["id"] == id))
        .ok_or_else(|| "没有该行，请重新读取行 ID".into())
}
fn check_list(l: &Value) -> Res<usize> {
    let len = l["headers"].as_array().ok_or("请先创建清单")?.len();
    valid(
        len > 0
            && l["widths"].as_array().is_some_and(|w| w.len() == len)
            && l["rows"].as_array().is_some_and(|rows| {
                rows.iter().all(|r| {
                    r["cells"]
                        .as_array()
                        .is_some_and(|v| v.len() == len && v.iter().all(Value::is_object))
                })
            }),
        "清单结构异常，未更改",
    )?;
    Ok(len)
}
fn set_cells(row: &mut Value, cells: &[String]) -> Res<()> {
    valid(
        row["cells"]
            .as_array()
            .is_some_and(|c| c.len() == cells.len()),
        "每一行需与列数对应",
    )?;
    for (i, s) in cells.iter().enumerate() {
        row["cells"][i]["text"] = json!(string(s, 8000)?);
    }
    Ok(())
}
fn blank_row(len: usize) -> Value {
    json!({"id":storage::new_id("row"),"done":false,"cells":vec![json!({"text":""});len]})
}
fn list_width(n: &mut BoardNode) -> Res<()> {
    let l = &n.extra["checklist"];
    check_list(l)?;
    let lane = l["widths"]
        .as_array()
        .unwrap()
        .iter()
        .try_fold(36., |acc, w| {
            w.as_f64()
                .filter(|x| *x > 0.)
                .map(|v| v + acc)
                .ok_or("无效列宽")
        })?;
    let dual = n
        .extra
        .get("appearance")
        .is_some_and(|a| a["listStyle"] == 3);
    n.w = (32. + if dual { 2. * lane + 12. } else { lane }).max(214.);
    n.extra.remove("h");
    Ok(())
}
// Board marks use UTF-16 offsets, like Range and HTMLTextAreaElement.
fn locate(text: &str, q: &str, occurrence: Option<usize>) -> Res<usize> {
    valid(
        !q.trim().is_empty() && string(q, 2048).is_ok(),
        "请提供非空的原文片段",
    )?;
    let mut matches = text.match_indices(q);
    let at = matches
        .nth(occurrence.unwrap_or(0))
        .ok_or("没有匹配的原文，请重新读取")?
        .0;
    valid(
        occurrence.is_some() || matches.next().is_none(),
        "这段文字出现多次，请指定从 0 开始的 occurrence",
    )?;
    Ok(text[..at].encode_utf16().count())
}
fn source_doc(root: &Path, b: &BoardFile, n: &BoardNode, idx: usize) -> Res<documents::Payload> {
    let d = n.docs.get(idx).ok_or("附件不存在")?;
    documents::read_payload(root, &b.project_id, &b.id, &d.path)
}
fn cell_image(root: &Path, b: &BoardFile, image: &ImageRef) -> Res<(String, u32, u32)> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let source = b
        .nodes
        .iter()
        .find(|n| n.id == image.node_id)
        .ok_or("找不到图片来源节点")?;
    let payload = source_doc(root, b, source, image.doc_index)?
        .attachment
        .ok_or("不是已挂载图片")?;
    valid(payload.images.len() == 1, "请选择单张图片附件")?;
    let asset = payload.images.values().next().unwrap();
    valid(
        matches!(asset.media_type.as_str(), "image/png" | "image/jpeg")
            && asset.size <= 2 * 1024 * 1024,
        "清单可复用 2 MiB 内的 PNG 或 JPEG 贴图",
    )?;
    let bytes = documents::verified_asset(root, &b.project_id, &b.id, asset)?;
    let (w, h) = crate::pocket::photo_size(&bytes)?;
    let scale = 1f64.min(440. / w as f64).min(360. / h as f64);
    Ok((
        format!(
            "data:{};base64,{}",
            asset.media_type,
            STANDARD.encode(bytes)
        ),
        (w as f64 * scale).ceil() as u32 + 20,
        (h as f64 * scale).ceil() as u32 + 36,
    ))
}

// Preserve anchors while shifting a column or editing around a quote.
// If an edit would silently erase an annotated passage, ask for an explicit removal.
fn remap(marks: &mut [Value], l: &Value, shift: Option<(usize, bool)>) -> Res<()> {
    for m in marks {
        let Some(row) = m["cell"]["rowId"].as_str() else {
            continue;
        };
        let r = row_at(l, row).map_err(|_| "该行有批注，请先处理相应划线")?;
        let mut c = m["cell"]["column"].as_u64().ok_or("批注列无效")? as usize;
        if let Some((i, insert)) = shift {
            valid(insert || c != i, "该列有批注，请先处理相应划线")?;
            if c >= i {
                c = if insert { c + 1 } else { c - 1 };
                m["cell"]["column"] = json!(c)
            }
        }
        let Some(q) = m["quote"].as_str() else {
            continue;
        };
        let text = l["rows"][r]["cells"][c]["text"]
            .as_str()
            .ok_or("批注单元格无效")?;
        let offset = m["offset"].as_u64().unwrap_or_default() as usize;
        if !text
            .encode_utf16()
            .skip(offset)
            .take(q.encode_utf16().count())
            .eq(q.encode_utf16())
        {
            m["offset"] =
                json!(locate(text, q, None).map_err(|_| "改动会使批注失去原文，请先处理批注")?);
        }
    }
    Ok(())
}

fn list_edit(
    root: &Path,
    b: &BoardFile,
    n: &mut BoardNode,
    edit: &Edit,
    marks: &mut [Value],
) -> Res<&'static str> {
    let mut l = n.extra.remove("checklist").ok_or("这不是清单节点")?;
    let len = check_list(&l)?;
    let mut shift = None;
    let mut resize = false;
    let action = match edit {
        Edit::Row {
            action,
            row_id,
            index,
            cells,
            height,
            done,
        } => {
            let count = l["rows"].as_array().unwrap().len();
            let i = if matches!(action, RowAction::Insert) {
                valid(
                    row_id.is_none() && count < 512,
                    "新增行由系统分配 ID，每张清单最多 512 行",
                )?;
                let i = index.unwrap_or(count);
                valid(i <= count, "插入位置超出清单范围")?;
                l["rows"].as_array_mut().unwrap().insert(i, blank_row(len));
                i
            } else {
                row_at(&l, row_id.as_deref().ok_or("请指定行 ID")?)?
            };
            match action {
                RowAction::Remove => {
                    valid(
                        count > 1
                            && index.is_none()
                            && cells.is_none()
                            && height.is_none()
                            && done.is_none(),
                        "请单独移除一行，至少保留一行",
                    )?;
                    l["rows"].as_array_mut().unwrap().remove(i);
                    "移除行"
                }
                RowAction::Move => {
                    let to = index.filter(|v| *v < count).ok_or("需要有效目标行号")?;
                    valid(
                        cells.is_none() && height.is_none() && done.is_none(),
                        "调序请单独操作",
                    )?;
                    let rows = l["rows"].as_array_mut().unwrap();
                    let row = rows.remove(i);
                    rows.insert(to, row);
                    "调整行序"
                }
                _ => {
                    let insert = matches!(action, RowAction::Insert);
                    valid(
                        insert
                            || index.is_none()
                                && (cells.is_some() || height.is_some() || done.is_some()),
                        "更新需要指定行内容、行高或完成状态",
                    )?;
                    let row = &mut l["rows"][i];
                    if let Some(c) = cells {
                        set_cells(row, c)?
                    }
                    if let Some(h) = height {
                        valid((32..=2000).contains(h), "行高超出范围")?;
                        row["height"] = json!(h)
                    }
                    if let Some(d) = done {
                        row["done"] = json!(d)
                    }
                    if insert {
                        "插入行"
                    } else {
                        "更新行"
                    }
                }
            }
        }
        Edit::Column {
            action,
            column,
            name,
            width: w,
        } => {
            resize = true;
            let i = *column;
            let insert = matches!(action, ColumnAction::Insert);
            valid(
                if insert {
                    i <= len && len < 24
                } else {
                    i < len
                },
                "列号越界或已达 24 列",
            )?;
            if let Some(x) = name {
                string(x, 120)?;
            }
            match action {
                ColumnAction::Insert => {
                    l["widths"]
                        .as_array_mut()
                        .unwrap()
                        .insert(i, json!(width(w.unwrap_or(120))?));
                    l["headers"]
                        .as_array_mut()
                        .unwrap()
                        .insert(i, json!(name.as_deref().unwrap_or("新列")));
                    for row in l["rows"].as_array_mut().unwrap() {
                        row["cells"]
                            .as_array_mut()
                            .unwrap()
                            .insert(i, json!({"text":""}));
                    }
                    shift = Some((i, true));
                    "插入列"
                }
                ColumnAction::Update => {
                    valid(name.is_some() || w.is_some(), "请提供列名或列宽")?;
                    if let Some(x) = name {
                        l["headers"][i] = json!(x)
                    }
                    if let Some(v) = w {
                        l["widths"][i] = json!(width(*v)?)
                    }
                    "更新列"
                }
                ColumnAction::Remove => {
                    valid(
                        len > 1 && name.is_none() && w.is_none(),
                        "请单独移除一列，至少保留一列",
                    )?;
                    for f in ["widths", "headers"] {
                        l[f].as_array_mut().unwrap().remove(i);
                    }
                    for row in l["rows"].as_array_mut().unwrap() {
                        row["cells"].as_array_mut().unwrap().remove(i);
                    }
                    shift = Some((i, false));
                    "移除列"
                }
            }
        }
        Edit::Cell {
            row_id,
            column,
            text,
            hot,
            image,
            clear_image,
        } => {
            let i = row_at(&l, row_id)?;
            let c = *column;
            valid(c < len, "列号越界")?;
            valid(
                text.is_some() || hot.is_some() || image.is_some() || clear_image == &Some(true),
                "请指定单元格变更",
            )?;
            let cell = &mut l["rows"][i]["cells"][c];
            valid(cell.is_object(), "单元格无效")?;
            if let Some(v) = text {
                cell["text"] = json!(string(v, 8000)?)
            }
            if let Some(v) = hot {
                cell["hot"] = json!(v)
            }
            if clear_image == &Some(true) {
                valid(image.is_none(), "不能同时清除和插入图片")?;
                cell.as_object_mut().unwrap().remove("image");
            }
            if let Some(src) = image {
                let (url, w, h) = cell_image(root, b, src)?;
                cell["image"] = json!(url);
                l["widths"][c] = json!(l["widths"][c].as_f64().unwrap_or(0.).max(w as f64));
                l["rows"][i]["height"] =
                    json!(l["rows"][i]["height"].as_f64().unwrap_or(0.).max(h as f64));
                resize = true;
            }
            "编辑单元格"
        }
        _ => return Err("清单操作无效".into()),
    };
    remap(marks, &l, shift)?;
    n.extra.insert("checklist".into(), l);
    if resize {
        list_width(n)?;
    }
    Ok(action)
}

// Keep an explicit title anchor attached to its original occurrence. This is
// also applied to workspace update_node, which predates the shared vocabulary.
pub fn check_title_marks(n: &mut BoardNode, title: &str) -> Res<()> {
    if let Some(Value::Array(marks)) = n.extra.get_mut("marks") {
        for mark in marks.iter_mut().filter(|m| m["resource"] == "title") {
            let Some(quote) = mark["quote"].as_str() else {
                continue;
            };
            let offset = mark["offset"].as_u64().unwrap_or_default() as usize;
            if !title
                .encode_utf16()
                .skip(offset)
                .take(quote.encode_utf16().count())
                .eq(quote.encode_utf16())
            {
                mark["offset"] = json!(locate(title, quote, None)
                    .map_err(|_| "标题改动会影响现有划线，请先处理批注")?);
            }
        }
    }
    Ok(())
}
pub fn apply(root: &Path, b: &mut BoardFile, id: &str, edit: &Edit) -> Res<&'static str> {
    let index = b
        .nodes
        .iter()
        .position(|n| n.id == id)
        .ok_or("找不到指定节点")?;
    let mut n = b.nodes[index].clone();
    if let Edit::Card {
        title,
        width,
        height,
    } = edit
    {
        crate::workspace_ai::edit_card(&mut n, title.clone(), *width, *height)?;
        b.nodes[index] = n;
        return Ok("调整标题或尺寸");
    }
    let mut marks = match n.extra.remove("marks") {
        Some(Value::Array(a)) => a,
        None => vec![],
        _ => return Err("原始批注格式异常".into()),
    };
    let mut link = None;
    let name = match edit {
        Edit::Card { .. } => unreachable!(),
        Edit::Task { enabled, done } => {
            valid(
                enabled.is_some() || done.is_some(),
                "请说明是否启用待办或是否完成",
            )?;
            if *enabled == Some(false) {
                valid(done.is_none(), "取消待办时无需设置完成状态")?;
                n.extra.remove("check");
                n.extra.remove("done");
                "转为普通记录"
            } else {
                valid(
                    !n.extra.contains_key("checklist")
                        && n.extra.get("sticker") != Some(&Value::Bool(true)),
                    "清单和纯贴图不能设为独立待办",
                )?;
                n.extra.insert("check".into(), json!(true));
                let status = done
                    .or_else(|| n.extra.get("done").and_then(Value::as_bool))
                    .unwrap_or(false);
                n.extra.insert("done".into(), json!(status));
                if status {
                    "勾选待办"
                } else {
                    "设为待办"
                }
            }
        }
        Edit::Appearance {
            font_family,
            font_size,
            background_color,
            background_effect,
            list_style,
            task_style,
            reset,
        } => {
            valid(
                *reset == Some(true)
                    || font_family.is_some()
                    || font_size.is_some()
                    || background_color.is_some()
                    || background_effect.is_some()
                    || list_style.is_some()
                    || task_style.is_some(),
                "请指定要调整的外观属性",
            )?;
            let mut a = n.extra.remove("appearance").unwrap_or(json!({}));
            valid(a.is_object(), "节点外观数据无效")?;
            let obj = a.as_object_mut().unwrap();
            if *reset == Some(true) {
                for k in [
                    "fontFamily",
                    "fontSize",
                    "backgroundColor",
                    "backgroundEffect",
                    "listStyle",
                    "taskStyle",
                ] {
                    obj.remove(k);
                }
            }
            if let Some(s) = font_family {
                valid(
                    matches!(s.as_str(), "system" | "serif" | "sans" | "mono" | "inherit"),
                    "字体无效",
                )?;
                if s == "inherit" {
                    obj.remove("fontFamily");
                } else {
                    obj.insert("fontFamily".into(), json!(s));
                }
            }
            if let Some(size) = font_size {
                if *size == 0 {
                    obj.remove("fontSize");
                } else {
                    valid((12..=48).contains(size), "字号应在 12 到 48 之间")?;
                    obj.insert("fontSize".into(), json!(size));
                }
            }
            if let Some(v) = background_color {
                if v.is_empty() {
                    obj.remove("backgroundColor");
                } else {
                    obj.insert("backgroundColor".into(), json!(rgb(v)?));
                }
            }
            if let Some(v) = background_effect {
                valid(
                    matches!(v.as_str(), "rim" | "water" | "sand" | "none"),
                    "特效无效",
                )?;
                if v == "none" {
                    obj.remove("backgroundEffect");
                } else {
                    obj.insert("backgroundEffect".into(), json!(v));
                }
            }
            if let Some(style) = task_style {
                valid(
                    n.extra.get("check") == Some(&Value::Bool(true))
                        && !n.extra.contains_key("checklist"),
                    "只有独立待办可设置待办样式",
                )?;
                match style.as_str() {
                    "mint" | "amber" => {
                        obj.insert("taskStyle".into(), json!(style));
                    }
                    "sky" => {
                        obj.remove("taskStyle");
                    }
                    _ => return Err("待办样式无效".into()),
                }
            }
            if let Some(v) = list_style {
                valid(
                    *v <= 3 && n.extra.contains_key("checklist"),
                    "请先创建清单，清单样式为 0 到 3",
                )?;
                obj.insert("listStyle".into(), json!(v));
            }
            if !obj.is_empty() {
                n.extra.insert("appearance".into(), a);
            }
            if n.extra.contains_key("checklist") && (list_style.is_some() || *reset == Some(true)) {
                list_width(&mut n)?
            }
            "修改节点外观"
        }
        Edit::HeatLabel {
            name,
            color,
            font_size,
        } => {
            if name.trim().is_empty() {
                n.extra.remove("heatLabel");
                "移除热力名称"
            } else {
                let old = n.extra.get("heatLabel");
                let size = font_size.unwrap_or_else(|| {
                    old.and_then(|o| o["fontSize"].as_u64()).unwrap_or(17) as u32
                });
                valid((12..=32).contains(&size), "热力字号应在 12 到 32 之间")?;
                let color = color
                    .as_deref()
                    .or_else(|| old.and_then(|o| o["color"].as_str()))
                    .unwrap_or("#00ab70");
                let label =
                    json!({"name":string(name.trim(),60)?,"color":rgb(color)?,"fontSize":size});
                n.extra.insert("heatLabel".into(), label);
                "设置热力名称"
            }
        }
        Edit::CreateList {
            headers,
            widths,
            rows,
            ..
        } => {
            valid(
                !n.extra.contains_key("checklist")
                    && ["check", "sticker"]
                        .iter()
                        .all(|k| n.extra.get(*k) != Some(&json!(true))),
                "请在普通节点新建清单，已有清单用行列操作",
            )?;
            let headers = headers
                .clone()
                .unwrap_or_else(|| vec!["时间".into(), "事项".into(), "备注".into()]);
            let len = headers.len();
            valid((1..=24).contains(&len), "清单需要 1 到 24 列")?;
            for h in &headers {
                string(h, 120)?;
            }
            let widths = widths.clone().unwrap_or_else(|| {
                if len == 3 {
                    vec![88, 186, 122]
                } else {
                    vec![144; len]
                }
            });
            valid(widths.len() == len, "列数与宽度数量不同")?;
            for v in &widths {
                width(*v)?;
            }
            let mut new_rows = vec![];
            if let Some(data) = rows {
                valid(data.len() <= 512, "请分批添加行")?;
                for r in data {
                    let mut row = blank_row(len);
                    set_cells(&mut row, r)?;
                    new_rows.push(row);
                }
            }
            if new_rows.is_empty() {
                new_rows.push(blank_row(len));
            }
            n.extra.insert(
                "checklist".into(),
                json!({"headers":headers,"widths":widths,"rows":new_rows}),
            );
            list_width(&mut n)?;
            "新建清单"
        }
        Edit::Row { .. } | Edit::Column { .. } | Edit::Cell { .. } => {
            list_edit(root, b, &mut n, edit, &mut marks)?
        }

        Edit::Annotate {
            quote,
            occurrence,
            row_id,
            column,
            source,
            doc_index,
            color,
            wide,
            connect_to,
            label,
        } => {
            let mut m = json!({"points":[],"quote":quote,"wide":wide.unwrap_or(false),"color":rgb(color.as_deref().unwrap_or("#ffcf42"))?});
            let source =
                source
                    .as_deref()
                    .unwrap_or(if row_id.is_some() { "cell" } else { "title" });
            valid(
                (source == "cell") == row_id.is_some()
                    && row_id.is_some() == column.is_some()
                    && (source == "document") == doc_index.is_some(),
                "请明确划线来源、行列或附件序号",
            )?;
            let doc;
            let text = match source {
                "cell" => {
                    let list = n.extra.get("checklist").ok_or("此节点没有清单")?;
                    let row = row_at(list, row_id.as_deref().unwrap())?;
                    m["cell"] = json!({"rowId":row_id,"column":column});
                    list["rows"][row]["cells"][column.unwrap()]["text"]
                        .as_str()
                        .ok_or("单元格不存在")?
                }
                "title" => {
                    m["resource"] = json!("title");
                    n.title.as_str()
                }
                "summary" => {
                    m["resource"] = json!("question");
                    n.summary.as_deref().unwrap_or_default()
                }
                "document" => {
                    let i = doc_index.unwrap();
                    doc = source_doc(root, b, &n, i)?.markdown;
                    m["resource"] = if n.docs[i].path == format!("docs/question_{}.md", n.id) {
                        json!("question")
                    } else {
                        json!(n.docs[i].path)
                    };
                    &doc
                }
                _ => return Err("划线来源无效".into()),
            };
            m["offset"] = json!(locate(text, quote, *occurrence)?);
            let same = marks.iter().position(|v| {
                v["quote"] == m["quote"]
                    && v["offset"] == m["offset"]
                    && v["cell"] == m["cell"]
                    && v["resource"] == m["resource"]
            });
            let mid = same
                .and_then(|i| marks[i]["id"].as_str())
                .map(str::to_owned)
                .unwrap_or_else(|| storage::new_id("ink"));
            m["id"] = json!(mid);
            if let Some(i) = same {
                // Preserve page metadata and geometry of a manual annotation.
                if let Some(v) = wide {
                    marks[i]["wide"] = json!(v)
                }
                if let Some(v) = color {
                    marks[i]["color"] = json!(rgb(v)?)
                }
            } else {
                marks.push(m);
            }
            link = Some((mid, connect_to, label, 0.5));
            "标注原文"
        }
        Edit::InkStroke {
            points,
            color,
            wide,
            connect_to,
            label,
        } => {
            valid(
                (2..=512).contains(&points.len())
                    && points.iter().flatten().all(|v| (0.0..=1.0).contains(v)),
                "手绘需要 2 到 512 个节点相对坐标",
            )?;
            let mid = storage::new_id("ink");
            marks.push(json!({"id":mid,"points":[points],"wide":wide.unwrap_or(false),"color":rgb(color.as_deref().unwrap_or("#ffcf42"))?}));
            link = Some((mid, connect_to, label, points.last().unwrap()[1]));
            "添加手绘笔迹"
        }
        Edit::Mark {
            mark_id,
            color,
            wide,
            connect_to,
            label,
            remove,
        } => {
            let i = marks
                .iter()
                .position(|m| m["id"] == *mark_id)
                .ok_or("未找到这条批注")?;
            if *remove == Some(true) {
                valid(
                    color.is_none() && wide.is_none() && connect_to.is_none() && label.is_none(),
                    "请单独删除划线",
                )?;
                marks.remove(i);
                for e in b.edges.iter_mut().filter(|e| {
                    e.from == id && e.extra.get("origin").is_some_and(|o| o["key"] == *mark_id)
                }) {
                    e.extra.remove("origin");
                }
                "撤销标注，保留普通连线"
            } else {
                valid(
                    color.is_some() || wide.is_some() || connect_to.is_some(),
                    "请指定标记的改动",
                )?;
                if let Some(v) = color {
                    marks[i]["color"] = json!(rgb(v)?)
                }
                if let Some(v) = wide {
                    marks[i]["wide"] = json!(v)
                }
                link = Some((mark_id.clone(), connect_to, label, 0.5));
                "调整批注"
            }
        }
    };
    if !marks.is_empty() {
        n.extra.insert("marks".into(), Value::Array(marks));
    }
    let mut added = false;
    if let Some((mid, to, label, y)) = link {
        valid(to.is_some() || label.is_none(), "命名连线时请指定目标节点")?;
        if let Some(to) = to {
            valid(
                to != id && b.nodes.iter().any(|v| &v.id == to),
                "批注连线目标无效",
            )?;
            if let Some(s) = label {
                string(s, 600)?;
            }
            let same = |e: &&mut BoardEdge| {
                e.from == id
                    && e.to == *to
                    && e.extra.get("origin").is_some_and(|o| o["key"] == mid)
            };
            if let Some(e) = b.edges.iter_mut().find(same) {
                if label.is_some() {
                    e.label = label.clone()
                }
            } else {
                b.edges.push(BoardEdge {
                    id: storage::new_id("e_ai"),
                    from: id.to_owned(),
                    to: to.clone(),
                    directed: true,
                    label: label.clone(),
                    created_at: storage::now_iso(),
                    extra: std::collections::BTreeMap::from([(
                        "origin".into(),
                        json!({"key":mid,"y":y}),
                    )]),
                });
                added = true;
            }
        }
    }
    n.updated_at = storage::now_iso();
    b.nodes[index] = n;
    Ok(if added { "从批注引出连线" } else { name })
}

pub fn summary(n: &BoardNode) -> Value {
    let l = n.extra.get("checklist");
    let a = n.extra.get("appearance").map(|v| {
        json!({
            "fontSize":v["fontSize"], "fontFamily":v["fontFamily"],
            "backgroundColor":v["backgroundColor"], "backgroundEffect":v["backgroundEffect"],
            "listStyle":v["listStyle"], "taskStyle":v["taskStyle"]
        })
    });
    let h = n
        .extra
        .get("heatLabel")
        .map(|v| json!({"name":v["name"],"fontSize":v["fontSize"],"color":v["color"]}));
    json!({"check":n.extra.get("check"),"done":n.extra.get("done"),"heatLabel":h,
        "appearance":a,"rows":l.and_then(|l|l["rows"].as_array()).map(Vec::len),
        "marks":n.extra.get("marks").and_then(Value::as_array).map_or(0,Vec::len)})
}

// Keep cell images, native attachment paths, ink geometry and sync metadata local.
pub fn details(n: &BoardNode, offset: usize) -> Value {
    let mut data = summary(n);
    let page = |len: usize| {
        if offset.saturating_add(8) < len {
            json!(offset + 8)
        } else {
            Value::Null
        }
    };
    data["nodeId"] = json!(n.id);
    data["title"] = json!(n.title);
    data["documents"] = json!(n
        .docs
        .iter()
        .enumerate()
        .skip(offset)
        .take(8)
        .map(|(i, d)| json!({"docIndex":i,"title":d.title}))
        .collect::<Vec<_>>());
    let mut next = page(n.docs.len());
    if let Some(l) = n.extra.get("checklist") {
        let rows = l["rows"].as_array().map(Vec::as_slice).unwrap_or_default();
        if next.is_null() {
            next = page(rows.len());
        }
        let slice=rows.iter().skip(offset).take(8).map(|r|{
            let cells=r["cells"].as_array().into_iter().flatten().map(|c|
                json!({"text":c["text"],"hot":c["hot"],"hasImage":c["image"].is_string()})).collect::<Vec<_>>();
            json!({"id":r["id"],"height":r["height"],"done":r["done"],"cells":cells})
        }).collect::<Vec<_>>();
        data["checklist"] =
            json!({"headers":l["headers"],"widths":l["widths"],"total":rows.len(),"rows":slice});
    }
    if let Some(marks) = n.extra.get("marks").and_then(Value::as_array) {
        if next.is_null() {
            next = page(marks.len());
        }
        data["ink"]=Value::Array(marks.iter().skip(offset).take(8).map(|m|{
            json!({"id":m["id"],"wide":m["wide"],"color":m["color"],"cell":m["cell"].as_object().map(|c|json!({"column":c.get("column"),"rowId":c.get("rowId")})),"quote":m["quote"],"offset":m["offset"],
                "source":match m["resource"].as_str(){Some("title")=>"title",Some("question")=>"summary",Some(_)=>"document",None if m["cell"].is_object()=>"cell",_=>"node"},
                "docIndex":n.docs.iter().position(|d|m["resource"]==d.path)})
        }).collect());
    }
    data["nextOffset"] = next;
    data
}
pub fn matches(n: &BoardNode, q: &str) -> bool {
    let term = q.to_lowercase();
    let hit = |s: &Value| s.as_str().is_some_and(|s| s.to_lowercase().contains(&term));
    n.extra.get("heatLabel").is_some_and(|x| hit(&x["name"]))
        || n.extra
            .get("marks")
            .and_then(Value::as_array)
            .is_some_and(|a| a.iter().any(|m| hit(&m["quote"])))
        || n.extra.get("checklist").is_some_and(|l| {
            l["headers"].as_array().into_iter().flatten().any(hit)
                || l["rows"].as_array().into_iter().flatten().any(|r| {
                    r["cells"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .any(|c| hit(&c["text"]))
                })
        })
}

pub fn preview(n: &BoardNode, edit: &Edit) -> String {
    let list = n.extra.get("checklist");
    let row = |id: &str| list.and_then(|l| row_at(l, id).ok().map(|i| &l["rows"][i]));
    let cell = |c: &Value| {
        format!(
            "{}{}{}",
            c["text"].as_str().unwrap_or(""),
            if c["hot"] == true { "（重点）" } else { "" },
            if c["image"].is_string() {
                "（含图）"
            } else {
                ""
            }
        )
    };
    let s = match edit {
        Edit::Task { .. } => if n.extra.get("check") != Some(&Value::Bool(true)) {
            "普通记录"
        } else if n.extra.get("done") == Some(&Value::Bool(true)) {
            "已完成"
        } else {
            "待完成"
        }
        .to_string(),
        Edit::Card { .. } => format!(
            "{} × {} · {}",
            n.w,
            n.extra
                .get("h")
                .map(Value::to_string)
                .unwrap_or("自动".into()),
            n.title
        ),
        Edit::Appearance { .. } => n
            .extra
            .get("appearance")
            .map(Value::to_string)
            .unwrap_or("跟随白板".into()),
        Edit::HeatLabel { .. } => n
            .extra
            .get("heatLabel")
            .map(Value::to_string)
            .unwrap_or("未命名".into()),
        Edit::Cell { row_id, column, .. } => row(row_id)
            .map(|r| format!("第 {} 列 · {}", column + 1, cell(&r["cells"][*column])))
            .unwrap_or_default(),
        Edit::Row {
            row_id: Some(id), ..
        } => row(id)
            .map(|r| {
                format!(
                    "第 {} 行 · {} · {}",
                    list.and_then(|l| row_at(l, id).ok()).unwrap_or_default() + 1,
                    if r["done"] == true {
                        "已完成"
                    } else {
                        "待完成"
                    },
                    r["cells"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .map(cell)
                        .collect::<Vec<_>>()
                        .join(" | ")
                )
            })
            .unwrap_or("已移除".into()),
        Edit::Row { .. } | Edit::Column { .. } | Edit::CreateList { .. } => list
            .map(|l| {
                format!(
                    "{} 行 · {} · 列宽 {}",
                    l["rows"].as_array().map_or(0, Vec::len),
                    l["headers"],
                    l["widths"]
                )
            })
            .unwrap_or("普通记录".into()),
        _ => {
            let marks = n
                .extra
                .get("marks")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
                .unwrap_or_default();
            let m = match edit {
                Edit::Mark { mark_id, .. } => marks.iter().find(|v| v["id"] == *mark_id),
                Edit::Annotate { quote, .. } => marks.iter().find(|v| v["quote"] == *quote),
                _ => marks.last(),
            };
            format!(
                "{} 项标注 · {}",
                marks.len(),
                m.map(|m| format!(
                    "{} {} {}",
                    if m["wide"] == true {
                        "高亮"
                    } else {
                        "划线"
                    },
                    m["quote"].as_str().unwrap_or("笔迹"),
                    m["color"]
                ))
                .unwrap_or_default()
            )
        }
    };
    s.chars().take(320).collect()
}

// In a copy, rows and ink get independent identities, with the same cell and document anchors.
pub fn renew_anchors(
    node: &mut BoardNode,
    question: &str,
) -> Res<std::collections::BTreeMap<String, String>> {
    let mut keys = std::collections::BTreeMap::new();
    let mut ids = std::collections::BTreeMap::new();
    if let Some(list) = node.extra.get_mut("checklist") {
        check_list(list)?;
        for row in list["rows"].as_array_mut().unwrap() {
            let old = row["id"].as_str().ok_or("原始行 ID 缺失")?.to_owned();
            let new = storage::new_id("row");
            valid(ids.insert(old, new.clone()).is_none(), "原始行 ID 重复")?;
            row["id"] = json!(new);
        }
    }
    if let Some(marks) = node.extra.get_mut("marks") {
        for m in marks.as_array_mut().ok_or("批注结构无效")? {
            valid(m.is_object(), "批注格式无效")?;
            let next = storage::new_id("ink");
            let previous = m["id"].as_str().ok_or("批注标识缺失")?.to_owned();
            valid(
                keys.insert(previous, next.clone()).is_none(),
                "原始批注 ID 重复",
            )?;
            m["id"] = json!(next);
            if let Some(old) = m["cell"]["rowId"].as_str() {
                m["cell"]["rowId"] = json!(ids.get(old).ok_or("批注缺失来源行")?);
            }
            if m["resource"] == question {
                m["resource"] = json!("question");
            }
        }
    }
    Ok(keys)
}
