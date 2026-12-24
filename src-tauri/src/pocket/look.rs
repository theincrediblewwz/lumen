// Only these properties belong to Pocket. Android resets preserve desktop
// effects and the appearance of tasks and checklists.
use super::{st::BoardNode, Item};
use serde_json::{json, Value};
const KEYS: [&str; 3] = ["fontFamily", "fontSize", "backgroundColor"];

pub(super) fn color(v: &Value) -> bool {
    v.as_str().is_some_and(|s| {
        s.len() == 7 && s.starts_with('#') && s.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
    })
}
pub(super) fn validate(a: Option<&Value>, label: Option<&Value>) -> Result<(), String> {
    if let Some(a) = a {
        if !a
            .as_object()
            .is_some_and(|m| m.keys().all(|k| KEYS.contains(&k.as_str())))
            || a.get("fontFamily")
                .is_some_and(|v| !matches!(v.as_str(), Some("system" | "sans" | "serif" | "mono")))
            || a.get("fontSize")
                .is_some_and(|v| !matches!(v.as_u64(), Some(12..=48)))
            || a.get("backgroundColor").is_some_and(|v| !color(v))
        {
            return Err("手机字体或底色无效".into());
        }
    }
    if let Some(l) = label {
        if !l.as_object().is_some_and(|o| o.len() == 3)
            || !l["name"]
                .as_str()
                .is_some_and(|n| !n.trim().is_empty() && n.chars().count() <= 60)
            || !matches!(l["fontSize"].as_u64(), Some(12..=32))
            || !color(&l["color"])
        {
            return Err("手机热力名称无效".into());
        }
    }
    Ok(())
}
pub(super) fn validate_item(i: &Item) -> Result<(), String> {
    if i.w
        .as_ref()
        .is_some_and(|w| !matches!(w.as_u64(), Some(134..=1440)))
        || i.style_reset.as_ref().is_some_and(|r| !r.is_boolean())
    {
        return Err("手机宽度或重置标志无效".into());
    }
    validate(i.appearance.as_ref(), i.heat_label.as_ref())
}
pub(super) fn styled(i: &Item) -> bool {
    i.w.is_some() || i.appearance.is_some() || i.heat_label.is_some() || i.style_reset.is_some()
}
pub(super) fn appearance(n: &BoardNode) -> Value {
    let mut a = json!({});
    for k in KEYS {
        if let Some(v) = n.extra.get("appearance").and_then(|a| a.get(k)) {
            a[k] = v.clone();
        }
    }
    a
}
pub(super) fn replace_appearance(n: &mut BoardNode, a: &Value) {
    let mut old = n
        .extra
        .get("appearance")
        .cloned()
        .filter(Value::is_object)
        .unwrap_or(json!({}));
    for k in KEYS {
        if !a[k].is_null() {
            old[k] = a[k].clone();
        } else {
            old.as_object_mut().unwrap().remove(k);
        }
    }
    if old == json!({}) {
        n.extra.remove("appearance");
    } else {
        n.extra.insert("appearance".into(), old);
    }
}
fn auto(n: &BoardNode) -> f64 {
    if n.extra.contains_key("checklist") {
        464.
    } else {
        260.
    }
}
// Baseline is the last *phone* value. Never claim an independently changed Mac field.
pub(super) fn apply(n: &mut BoardNode, i: &Item, fresh: bool, force: bool) -> bool {
    if !styled(i) {
        return true;
    }
    let prev = n.extra.get("pocketLook").cloned().unwrap_or(Value::Null);
    let mut next = i.appearance.clone().unwrap_or(json!({}));
    if i.style_reset == Some(json!(true)) {
        next = json!({});
    } else if let Some(l) = &i.heat_label {
        next["heatLabel"] = l.clone();
    }
    if let Some(w) = &i.w {
        next["w"] = w.clone();
    }
    let mut live = appearance(n);
    live["w"] = json!(n.w);
    if let Some(l) = n.extra.get("heatLabel") {
        live["heatLabel"] = l.clone()
    }
    for k in KEYS.into_iter().chain(["w", "heatLabel"]) {
        if next[k] == prev[k] {
            continue;
        }
        let equal = |x: &Value| {
            if k == "w" {
                n.w == x.as_f64().unwrap_or_else(|| auto(n))
            } else {
                live[k] == *x
            }
        };
        if !fresh && !force && !equal(&prev[k]) && !equal(&next[k]) {
            return false;
        }
        live[k] = next[k].clone();
    }
    n.w = live["w"].as_f64().unwrap_or_else(|| auto(n));
    replace_appearance(n, &live);
    if live["heatLabel"].is_null() {
        n.extra.remove("heatLabel");
    } else {
        n.extra
            .insert("heatLabel".into(), live["heatLabel"].clone());
    }
    n.extra.insert("pocketLook".into(), next);
    n.extra.insert("pocketLookRev".into(), json!(i.rev));
    true
}

#[test]
fn same_rev_style_backfill_preserves_local_changes_and_rejects_bad_packets() {
    let root = std::env::temp_dir().join(super::st::new_id("style7"));
    super::st::ensure_storage(&root).unwrap();
    let mut packet = json!({"boards":[{"id":"b","title":"外观","rev":1,"items":[{"id":"t","text":"手机原文","rev":1,"check":true,"done":false,"x":0,"y":0}]}]});
    let send = |d: &Value| super::ingest(&root, &super::bytes(d).unwrap());
    send(&packet).unwrap();
    let pid = &super::st::read_index(&root).unwrap().projects[0].id;
    let bid = &super::st::read_project(&root, pid).unwrap().boards[0].id;
    let read = || super::st::load_board(&root, pid, bid).unwrap();
    let mut b = read();
    let n = &mut b.nodes[0];
    n.title = "电脑改稿".into();
    n.extra.insert(
        "appearance".into(),
        json!({"backgroundEffect":"water","listStyle":2,"taskStyle":"mint"}),
    );
    super::st::save_board(&root, &b).unwrap();
    let input = &mut packet["boards"][0]["items"][0];
    input["w"] = json!(320);
    input["appearance"] = json!({"fontFamily":"mono","fontSize":22});
    input["heatLabel"] = json!({"name":"🪸".repeat(60),"color":"#12ab00","fontSize":17});
    send(&packet).unwrap();
    send(&packet).unwrap();
    let mut b = read();
    assert_eq!(b.nodes.len(), 1);
    assert_eq!(b.nodes[0].title, "电脑改稿");
    assert_eq!(b.nodes[0].w, 320.);
    assert_eq!(b.nodes[0].extra["appearance"]["backgroundEffect"], "water");
    let mut invalid = packet.clone();
    invalid["boards"][0]["items"][0]["heatLabel"]["name"] = json!("🪸".repeat(61));
    assert!(send(&invalid).is_err());
    b.nodes[0].title = "手机原文".into();
    super::st::save_board(&root, &b).unwrap();
    let input = &mut packet["boards"][0]["items"][0];
    input["rev"] = json!(2);
    input["styleReset"] = json!(true);
    for k in ["w", "appearance", "heatLabel"] {
        input.as_object_mut().unwrap().remove(k);
    }
    send(&packet).unwrap();
    let b = read();
    assert_eq!(b.nodes[0].w, 260.);
    assert!(!b.nodes[0].extra.contains_key("heatLabel"));
    assert_eq!(
        b.nodes[0].extra["appearance"],
        json!({"backgroundEffect":"water","listStyle":2,"taskStyle":"mint"})
    );
    let mut b = read();
    b.nodes[0].w = 500.;
    super::st::save_board(&root, &b).unwrap();
    packet["boards"][0]["items"][0]["rev"] = json!(3);
    packet["boards"][0]["items"][0]["w"] = json!(410);
    send(&packet).unwrap();
    send(&packet).unwrap();
    assert_eq!(
        read().nodes.iter().map(|n| n.w).collect::<Vec<_>>(),
        vec![500., 410.]
    );
    std::fs::remove_dir_all(root).unwrap();
}
