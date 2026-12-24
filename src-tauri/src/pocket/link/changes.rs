use super::*;
use crate::storage::{BoardEdge, BoardFile, BoardNode};

impl Ledger {
    fn observe(&mut self, k: String, data: Value, original: Value) {
        let row = self.rows.entry(k).or_default();
        if row.revision == 0 || row.deleted || row.data != data {
            self.head += 1;
            row.revision = self.head;
            row.deleted = false;
            row.data = data;
        }
        row.original = original;
    }
}
pub(super) fn capture(root: &Path, b: &BoardFile, l: &mut Ledger, files: &Files) -> Res<()> {
    let mut missing = l.rows.keys().cloned().collect::<Set<_>>();
    if markdown_board::kind(b).is_some() {
        let doc = markdown_board::MarkdownDocument::read(b)?;
        let mut data = assets::inline_text(doc.text());
        data["name"] = json!(b.name);
        l.observe(format!("document:{}", b.id), data, Value::Null);
        return Ok(());
    }
    let mut seen = Set::new();
    for n in &b.nodes {
        let k = format!("node:{}", st::safe_id(&n.id)?);
        if !seen.insert(k.clone()) {
            return Err("节点标识重复".into());
        }
        missing.remove(&k);
        let mut data = json!({"title":n.title,"x":n.x,"y":n.y,"w":n.w,"color":n.color,
            "appearance":look::appearance(n),"heatLabel":n.extra.get("heatLabel"),
            "check":n.extra.get("check").and_then(Value::as_bool).unwrap_or(false),
            "done":n.extra.get("done").and_then(Value::as_bool).unwrap_or(false),
            "docs":assets::describe_docs(root,b,n,files)?,"reminder":n.extra.get("reminder")});
        if let Some(list) = n.extra.get("checklist") {
            // Only the three-column plain representation can be replaced by a phone.
            let mut portable = list.clone();
            let simple = plain_list(list).is_ok();
            if !simple {
                if let Some(rows) = portable["rows"].as_array_mut() {
                    for row in rows {
                        if let Some(cells) = row["cells"].as_array_mut() {
                            for cell in cells {
                                *cell = json!({"text":cell["text"]})
                            }
                        }
                    }
                }
                data["listReadOnly"] = json!(true);
            }
            data["checklist"] = portable;
        }
        l.observe(k, data, json!(n));
    }
    for e in &b.edges {
        let k = format!("edge:{}", st::safe_id(&e.id)?);
        if !seen.insert(k.clone()) {
            return Err("连线标识重复".into());
        }
        missing.remove(&k);
        l.observe(
            k,
            json!({"from":e.from,"to":e.to,"directed":e.directed,"label":e.label}),
            json!(e),
        );
    }
    let meta = format!("board:{}", b.id);
    missing.remove(&meta);
    l.observe(
        meta,
        json!({"name":b.name,"order":b.nodes.iter().map(|n|&n.id).collect::<Vec<_>>()}),
        Value::Null,
    );
    for k in missing {
        let row = l.rows.get_mut(&k).unwrap();
        if !row.deleted {
            l.head += 1;
            row.revision = l.head;
            row.deleted = true;
        }
    }
    Ok(())
}
fn plain_list(v: &Value) -> Res<()> {
    let list = v
        .as_object()
        .filter(|o| o.len() == 3)
        .ok_or("复杂清单请在电脑编辑")?;
    if list.get("headers") != Some(&json!(["时间", "事项", "备注"]))
        || !v["widths"].as_array().is_some_and(|a| {
            a.len() == 3
                && a.iter()
                    .all(|w| w.as_f64().is_some_and(|x| (32.0..=2000.).contains(&x)))
        })
    {
        return Err("仅支持三列清单".into());
    }
    let mut ids = std::collections::HashSet::new();
    if !v["rows"].as_array().is_some_and(|a| {
        a.len() <= 256
            && a.iter()
                .all(|row| super::super::list::valid_row(row, &mut ids))
    }) {
        return Err("无效的清单行".into());
    }
    Ok(())
}
fn marked(n: &BoardNode) -> bool {
    n.extra
        .get("marks")
        .and_then(Value::as_array)
        .is_some_and(|a| !a.is_empty())
}
pub(super) fn reason(b: &BoardFile, c: &Change, old: Option<&Record>) -> Res<Option<String>> {
    st::safe_id(&c.id)?;
    if !matches!(c.kind.as_str(), "node" | "edge" | "board" | "document") {
        return Err("不支持的修改类型".into());
    }
    if c.delete {
        if !c.set.is_null() || !matches!(c.kind.as_str(), "node" | "edge") {
            return Err("不能从手机删除整块白板".into());
        }
    } else if !c.set.is_object() {
        return Err("缺少变更内容".into());
    }
    if old.is_some_and(|r| r.deleted) {
        return Ok(Some("电脑已删除，需人工确认恢复".into()));
    }
    if old.map_or(0, |r| r.revision) != c.base || old.is_none() && c.delete {
        return Ok(Some("两端版本不同".into()));
    }
    if c.kind == "node" {
        if let Some(n) = b.nodes.iter().find(|n| n.id == c.id) {
            if marked(n)
                && (c.delete
                    || ["title", "checklist", "docs"]
                        .iter()
                        .any(|k| c.set.get(k).is_some()))
            {
                return Ok(Some("涉及批注原文，请核对".into()));
            }
        }
    }
    Ok(None)
}
fn coord(v: &Value) -> Res<f64> {
    v.as_f64()
        .filter(|n| n.abs() <= 10_000_000.)
        .ok_or_else(|| "坐标超出白板范围".into())
}
fn text(v: &Value) -> Res<String> {
    v.as_str()
        .filter(|s| s.len() <= 1024 * 1024)
        .map(str::to_owned)
        .ok_or_else(|| "文本无效或过长".into())
}
fn flag(v: &Value) -> Res<bool> {
    v.as_bool().ok_or_else(|| "开关无效".into())
}
pub(super) fn apply(
    root: &Path,
    b: &mut BoardFile,
    c: &Change,
    dev: &str,
    grant: &str,
    files: &mut Files,
) -> Res<()> {
    let date = st::now_iso();
    let base = format!("{}/{}", b.project_id, b.id);
    if c.kind == "document" {
        if c.id != b.id || c.delete || c.set.as_object().map(|m| m.len()) != Some(1) {
            return Err("文档修改无效".into());
        }
        let updated = if let Some(blob) = c.set.get("body") {
            String::from_utf8(assets::staged(root, dev, grant, blob)?).map_err(err)?
        } else {
            text(&c.set["text"])?
        };
        markdown_board::MarkdownDocument::read(b)?.replace_text(updated, b)?;
        return markdown_board::validate(b);
    }
    markdown_board::ensure_graph(b)?;
    let id = &c.id;
    if c.delete {
        if c.kind == "node" {
            b.nodes.retain(|n| n.id != *id);
            b.edges.retain(|e| e.from != *id && e.to != *id);
        } else if c.kind == "edge" {
            b.edges.retain(|e| e.id != *id)
        } else {
            return Err("不能删除整块白板".into());
        }
        return Ok(());
    }
    let fields = c
        .set
        .as_object()
        .filter(|o| !o.is_empty())
        .ok_or("缺少字段")?;
    match c.kind.as_str() {
        "board" => {
            if id != &b.id || fields.len() != 1 {
                return Err("只能调整节点排序".into());
            }
            let order = c.set["order"]
                .as_array()
                .filter(|o| o.len() == b.nodes.len())
                .ok_or("排序需包含所有节点")?;
            let positions: Map<_, _> = order
                .iter()
                .enumerate()
                .map(|(i, v)| (v.as_str().unwrap_or(""), i))
                .collect();
            if b.nodes
                .iter()
                .any(|n| !positions.contains_key(n.id.as_str()))
            {
                return Err("排序内容已变化".into());
            }
            b.nodes.sort_by_key(|n| positions[n.id.as_str()]);
        }
        "node" => {
            let idx = b.nodes.iter().position(|n| n.id == *id);
            let mut n = idx
                .map(|i| b.nodes[i].clone())
                .unwrap_or_else(|| BoardNode {
                    id: id.clone(),
                    title: String::new(),
                    x: 0.,
                    y: 0.,
                    w: 260.,
                    docs: vec![],
                    color: None,
                    summary: None,
                    created_at: date.clone(),
                    updated_at: date.clone(),
                    extra: Map::new(),
                });
            if idx.is_none()
                && (!fields.contains_key("title")
                    || !fields.contains_key("x")
                    || !fields.contains_key("y"))
            {
                return Err("新节点缺少正文或坐标".into());
            }
            for (k, v) in fields {
                match k.as_str() {
                    "title" => n.title = text(v)?,
                    "x" => n.x = coord(v)?,
                    "y" => n.y = coord(v)?,
                    "w" => {
                        n.w = if v.is_null() {
                            260.
                        } else {
                            v.as_f64()
                                .filter(|x| (120.0..=4000.).contains(x))
                                .ok_or("宽度无效")?
                        }
                    }
                    "color" => {
                        n.color = if v.is_null() {
                            None
                        } else if look::color(v) {
                            Some(text(v)?)
                        } else {
                            return Err("节点颜色无效".into());
                        }
                    }
                    "appearance" => {
                        if !v.is_null() {
                            look::validate(Some(v), None)?;
                        }
                        look::replace_appearance(&mut n, v);
                    }
                    "check" | "done" => {
                        n.extra.insert(k.clone(), json!(flag(v)?));
                    }
                    "heatLabel" | "checklist" | "reminder" => {
                        if k == "checklist"
                            && n.extra.get(k).is_some_and(|l| plain_list(l).is_err())
                        {
                            return Err("带图片、自定义列或格式的清单请在电脑编辑".into());
                        }
                        if v.is_null() {
                            n.extra.remove(k);
                        } else {
                            match k.as_str() {
                                "heatLabel" => look::validate(None, Some(v))?,
                                "checklist" => plain_list(v)?,
                                _ => {
                                    if !v.is_object() || encode(v)?.len() > 8192 {
                                        return Err("日程无效".into());
                                    }
                                }
                            }
                            n.extra.insert(k.clone(), v.clone());
                        }
                    }
                    "docs" => {}
                    _ => return Err("包含不支持的节点字段".into()),
                }
            }
            if let Some(v) = fields.get("docs") {
                assets::attach(root, &base, &mut n, v, dev, grant, files)?;
            }
            let task = n.extra.get("check") == Some(&Value::Bool(true));
            if task && n.extra.contains_key("checklist")
                || !task && n.extra.get("done") == Some(&Value::Bool(true))
            {
                return Err("待办与清单状态矛盾".into());
            }
            n.updated_at = date;
            if let Some(i) = idx {
                b.nodes[i] = n
            } else {
                b.nodes.push(n)
            }
        }
        "edge" => {
            let idx = b.edges.iter().position(|e| e.id == *id);
            let mut e = idx
                .map(|i| b.edges[i].clone())
                .unwrap_or_else(|| BoardEdge {
                    id: id.clone(),
                    from: String::new(),
                    to: String::new(),
                    directed: true,
                    label: None,
                    created_at: date,
                    extra: Map::new(),
                });
            for (k, v) in fields {
                match k.as_str() {
                    "from" => e.from = super::id(&c.set, k)?.into(),
                    "to" => e.to = super::id(&c.set, k)?.into(),
                    "directed" => e.directed = flag(v)?,
                    "label" => e.label = if v.is_null() { None } else { Some(text(v)?) },
                    _ => return Err("不支持的连线字段".into()),
                }
            }
            if let Some(i) = idx {
                b.edges[i] = e
            } else {
                b.edges.push(e)
            }
        }
        _ => return Err("不支持的记录".into()),
    }
    Ok(())
}
pub(super) fn save(
    root: &Path,
    b: &mut BoardFile,
    original: &BoardFile,
    l: &mut Ledger,
    files: &mut Files,
) -> Res<()> {
    let ids: Set<_> = b.nodes.iter().map(|n| &n.id).collect();
    if b.edges
        .iter()
        .any(|e| e.from == e.to || !ids.contains(&e.from) || !ids.contains(&e.to))
    {
        return Err("连线端点缺失，整批未提交".into());
    }
    b.updated_at = st::now_iso();
    let base = format!("{}/{}", b.project_id, b.id);
    // Keep a before-image alongside the existing snapshot history. All referenced files
    // are immutable or retained; unlinking a document never removes its bytes.
    let snapshot = format!(
        "{base}/.snapshots/board.{}-{}.backup.json",
        chrono::Utc::now().format("%Y%m%dT%H%M%SZ"),
        st::new_id("phone")
    );
    files.insert(snapshot, encode(original)?);
    files.insert(
        format!("{base}/board.json"),
        serde_json::to_vec_pretty(b).map_err(err)?,
    );
    capture(root, b, l, files)?;
    Ok(())
}
pub(super) fn restore(b: &mut BoardFile, key: &str, record: &Record) -> Res<()> {
    if !record.deleted {
        return Err("该记录已经恢复".into());
    }
    match key.split_once(':').map(|p| p.0) {
        Some("node") => b
            .nodes
            .push(serde_json::from_value(record.original.clone()).map_err(err)?),
        Some("edge") => b
            .edges
            .push(serde_json::from_value(record.original.clone()).map_err(err)?),
        _ => return Err("无法恢复此对象".into()),
    }
    Ok(())
}
