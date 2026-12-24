use super::{st, Item};
use serde_json::{json, Value};
use std::collections::HashSet;

pub(super) fn valid_row(row: &Value, ids: &mut HashSet<String>) -> bool {
    let Some(id) = row["id"].as_str() else {
        return false;
    };
    let Some(cells) = row["cells"].as_array() else {
        return false;
    };
    row.as_object().is_some_and(|o| o.len() == 3)
        && (1..=128).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
        && ids.insert(id.to_owned())
        && row["done"].is_boolean()
        && cells.len() == 3
        && cells[1]["text"]
            .as_str()
            .is_some_and(|s| !s.trim().is_empty())
        && cells.iter().all(|cell| {
            cell.as_object().is_some_and(|o| o.len() == 1)
                && cell["text"].as_str().is_some_and(|text| text.len() <= 8192)
        })
}

pub(super) fn validate(n: &Item) -> Result<(), String> {
    if n.done && !n.check {
        return Err("普通记录不能标记为已完成".into());
    }
    let Some(list) = &n.checklist else {
        return Ok(());
    };
    let mut ids = HashSet::new();
    if n.check
        || n.done
        || n.image.is_some()
        || !list.as_object().is_some_and(|o| o.len() == 3)
        || list["headers"] != json!(["时间", "事项", "备注"])
        || list["widths"] != json!([88, 186, 122])
        || list.to_string().len() > 262144
        || !list["rows"].as_array().is_some_and(|rows| {
            (1..=256).contains(&rows.len()) && rows.iter().all(|r| valid_row(r, &mut ids))
        })
    {
        return Err("手机清单格式错误、含额外附件或超过容量".into());
    }
    Ok(())
}

pub(super) fn height(node: &st::BoardNode) -> f64 {
    let Some(rows) = node
        .extra
        .get("checklist")
        .and_then(|l| l["rows"].as_array())
    else {
        return 0.;
    };
    rows.iter()
        .map(|row| {
            let lines = row["cells"]
                .as_array()
                .into_iter()
                .flatten()
                .zip([4, 10, 6])
                .map(|(c, w)| {
                    c["text"]
                        .as_str()
                        .unwrap_or("")
                        .split('\n')
                        .map(|s| s.chars().count().max(1).div_ceil(w))
                        .sum::<usize>()
                })
                .max()
                .unwrap_or(1);
            (lines as f64 * 24. + 22.).max(row["height"].as_f64().unwrap_or(0.))
        })
        .sum::<f64>()
        + 76.
}

// Keep the last received content separate from the live editor data. Geometry,
// appearance and unrelated desktop documents do not by themselves conflict.
fn snapshot(node: &st::BoardNode) -> Value {
    json!({"check":node.extra.get("check").and_then(Value::as_bool).unwrap_or(false),
           "done":node.extra.get("done").and_then(Value::as_bool).unwrap_or(false),
           "checklist":node.extra.get("checklist")})
}

pub(super) fn untouched(old: &st::BoardNode, n: &Item) -> bool {
    if old.extra.get("pocketText").and_then(Value::as_str) != Some(&old.title) {
        return false;
    }
    match old.extra.get("pocketState") {
        Some(previous) if previous != &snapshot(old) => return false,
        None if old.extra.contains_key("checklist") || old.extra.contains_key("check") => {
            return false
        }
        _ => {}
    }
    // Keep the exact page underlying hand-drawn strokes and text anchors.
    if old
        .extra
        .get("marks")
        .and_then(Value::as_array)
        .is_some_and(|a| !a.is_empty())
    {
        return old.title == n.text
            && old.extra.get("checklist") == n.checklist.as_ref()
            && n.image.is_none();
    }
    true
}

pub(super) fn apply(node: &mut st::BoardNode, task: bool, done: bool, data: Option<Value>) {
    node.extra.insert("check".into(), json!(task));
    node.extra.insert("done".into(), json!(done));
    if let Some(list) = data {
        if !node.extra.contains_key("checklist") {
            // Native listWidth: outer padding + check column + three columns.
            node.w = node.w.max(32. + 36. + 88. + 186. + 122.);
        }
        node.extra.insert("checklist".into(), list);
    } else {
        node.extra.remove("checklist");
    }
    node.extra.insert("pocketState".into(), snapshot(node));
}
