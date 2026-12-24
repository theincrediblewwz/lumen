use super::*;
pub(super) struct Library {
    pub(super) root: std::path::PathBuf,
    b: String,
    p: String,
    grant: String,
}
impl Drop for Library {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}
impl Library {
    pub(super) fn new() -> Self {
        let root = std::env::temp_dir().join(st::new_id("device_test"));
        st::ensure_storage(&root).unwrap();
        let p = st::create_project(&root, "隔离测试").unwrap().id;
        let b = st::create_board(&root, &p, "原白板").unwrap().id;
        let mut board = st::load_board(&root, &p, &b).unwrap();
        board.viewport.zoom = 0.4;
        board.extra.insert("desk".into(), json!(true));
        board.nodes.push(serde_json::from_value(json!({"id":"a","title":"原文","x":2,"y":3,"w":300,
            "docs":[],"created_at":"then","updated_at":"then","appearance":{"backgroundEffect":"water"}})).unwrap());
        st::save_board(&root, &board).unwrap();
        let g = Grant::new().unwrap();
        let grant = g.token.clone();
        let mut s = State::load(&root).unwrap();
        s.devices.insert(
            "phone".into(),
            Device {
                name: "手机".into(),
                channel: Channel::Lan,
                paused: false,
                last: 0,
                boards: Map::from([(b.clone(), g)]),
            },
        );
        s.commit(&root, Files::new()).unwrap();
        Self { root, b, p, grant }
    }
    pub(super) fn board(&self) -> st::BoardFile {
        st::load_board(&self.root, &self.p, &self.b).unwrap()
    }
    fn call(&self, mut q: Value) -> Res<Value> {
        q["board"] = json!(self.b);
        q["grant"] = json!(self.grant);
        q["v"] = json!(2);
        q["caps"] = json!(CAPS);
        exchange(&self.root, "phone", &q)
    }
    fn start(&self) -> u64 {
        self.call(json!({"op":"accept"})).unwrap();
        let x = self.call(json!({"op":"pull","after":0})).unwrap();
        self.call(json!({"op":"ack","cursor":x["cursor"]})).unwrap();
        x["rows"][0]["rev"].as_u64().unwrap()
    }
    fn decide(&self, q: Value) -> Res<()> {
        center::resolve(
            &self.root,
            &mut State::load(&self.root)?,
            &Catalog::read(&self.root)?,
            &q,
        )
    }
}
#[test]
fn first_preview_selection_and_revocation() {
    let t = Library::new();
    assert!(t.call(json!({"op":"pull","after":0})).is_err());
    let c = Catalog::read(&t.root).unwrap();
    let ids = Set::from([t.b.clone()]);
    let v = center::preview(&t.root, &c, &ids).unwrap();
    assert_eq!(v["boards"][0]["nodes"], 1);
    let mut s = State::load(&t.root).unwrap();
    let second = st::create_board(&t.root, &t.p, "第二块").unwrap().id;
    let mut b = t.board();
    b.nodes[0].title = "预览后编辑".into();
    st::save_board(&t.root, &b).unwrap();
    assert!(center::select(
        &t.root,
        &mut s,
        &c,
        "phone",
        &json!({"boards":ids,"revision":v["revision"]})
    )
    .is_err());
    let c = Catalog::read(&t.root).unwrap();
    let ids = Set::from([t.b.clone(), second]);
    let v = center::preview(&t.root, &c, &ids).unwrap();
    center::select(
        &t.root,
        &mut s,
        &c,
        "phone",
        &json!({"boards":ids,"revision":v["revision"]}),
    )
    .unwrap();
    assert_eq!(
        t.call(json!({"op":"hello"})).unwrap()["boards"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    t.start();
    assert!(t.call(json!({"op":"ack","cursor":90})).is_err());
    for remove in [false, true] {
        let mut s = State::load(&t.root).unwrap();
        if remove {
            s.devices.clear()
        } else {
            s.devices.get_mut("phone").unwrap().paused = true
        }
        s.commit(&t.root, Files::new()).unwrap();
        assert!(t.call(json!({"op":"pull","after":0})).is_err());
    }
}
#[test]
fn offline_delta_move_retry_conflict_and_reopen() {
    let t = Library::new();
    let rev = t.start();
    let push = json!({"op":"push","seq":1,"changes":[
        {"kind":"node","id":"a","base":rev,"set":{"title":"安卓 $x^2$","x":120,"y":42,"appearance":{"fontSize":18},"reminder":{"at":"10:00"}}},
        {"kind":"node","id":"b","base":0,"set":{"title":"办事","x":1,"y":2,"check":true,"done":false}},
        {"kind":"edge","id":"arrow","base":0,"set":{"from":"a","to":"b","label":"关系"}}]});
    let receipt = t.call(push.clone()).unwrap();
    assert_eq!(t.call(push.clone()).unwrap(), receipt);
    let mut other = push;
    other["changes"][0]["set"]["title"] = json!("另一次");
    assert!(t.call(other).is_err());
    let mut b = t.board();
    assert_eq!(b.nodes.len(), 2);
    assert_eq!(b.edges.len(), 1);
    assert_eq!(b.nodes[0].x, 120.);
    assert_eq!(b.viewport.zoom, 0.4_f64);
    assert_eq!(b.nodes[0].extra["appearance"]["backgroundEffect"], "water");
    let after = receipt["head"].as_u64().unwrap();
    let rev = State::load(&t.root).unwrap().boards[&t.b].rows["node:a"].revision;
    b.nodes[0].title = "离线电脑稿".into();
    st::save_board(&t.root, &b).unwrap();
    let result=t.call(json!({"op":"push","seq":2,"changes":[{"kind":"node","id":"a","base":rev,"set":{"title":"手机离线稿"}}]})).unwrap();
    assert_eq!(result["conflicts"].as_array().unwrap().len(), 1);
    assert_eq!(t.board().nodes[0].title, "离线电脑稿");
    let x = t.call(json!({"op":"pull","after":0})).unwrap();
    let diff = t.call(json!({"op":"pull","after":after})).unwrap();
    assert_eq!(diff["rows"].as_array().unwrap().len(), 1);
    assert_eq!(diff["rows"][0]["data"]["title"], "离线电脑稿");
    assert_eq!(diff["cursor"], x["cursor"]);
    t.decide(json!({"op":"resolve","board":t.b,"conflict":result["conflicts"][0],"choice":"phone","rev":diff["rows"][0]["rev"]})).unwrap();
    assert_eq!(t.board().nodes[0].title, "手机离线稿");
    assert!(State::load(&t.root).unwrap().conflicts.is_empty());
    assert!(!st::list_snapshots(&t.root, &t.p, &t.b).unwrap().is_empty());
}
#[test]
fn deletion_retains_marks_and_stale_phone_cannot_recreate() {
    let t = Library::new();
    let mut b = t.board();
    b.nodes[0]
        .extra
        .insert("marks".into(), json!([{"id":"keep"}]));
    st::save_board(&t.root, &b).unwrap();
    let rev = t.start();
    let x=t.call(json!({"op":"push","seq":1,"changes":[{"id":"a","kind":"node","base":rev,"delete":true}]})).unwrap();
    assert!(x["conflicts"][0].is_string());
    t.decide(
        json!({"op":"resolve","choice":"phone","conflict":x["conflicts"][0],"rev":rev,"board":t.b}),
    )
    .unwrap();
    assert!(t.board().nodes.is_empty());
    let x=t.call(json!({"op":"push","seq":2,"changes":[{"id":"a","kind":"node","base":rev,"set":{"x":1}}]})).unwrap();
    assert!(x["conflicts"][0].is_string());
    assert!(t.board().nodes.is_empty());
    let deleted = State::load(&t.root).unwrap().boards[&t.b].rows["node:a"].revision;
    t.decide(json!({"op":"restore","board":t.b,"key":"node:a","rev":deleted}))
        .unwrap();
    assert_eq!(t.board().nodes[0].extra["marks"][0]["id"], "keep");
    let mut b = t.board();
    b.nodes.clear();
    st::save_board(&t.root, &b).unwrap();
    let x = t.call(json!({"op":"pull","after":0})).unwrap();
    assert!(x["rows"]
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v["deleted"] == true && v["data"].is_null()));
}
#[test]
fn resumable_images_markdown_and_transaction_failure() {
    let t = Library::new();
    let rev = t.start();
    let image=STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=").unwrap();
    let md = "# 研发\n\n$x^2$".as_bytes().to_vec();
    let mut items = Vec::new();
    for (kind, bytes) in [("image", image.clone()), ("markdown", md.clone())] {
        let h = docs::hash(&bytes);
        let mut q = json!({"op":"put","sha256":h,"size":bytes.len(),"offset":0,"bytes":STANDARD.encode(&bytes[..4])});
        assert_eq!(t.call(q.clone()).unwrap()["received"], 4);
        assert_eq!(t.call(q.clone()).unwrap()["received"], 4);
        q["offset"] = json!(4);
        q["bytes"] = json!(STANDARD.encode(&bytes[4..]));
        assert_eq!(t.call(q.clone()).unwrap()["complete"], true);
        assert_eq!(t.call(q).unwrap()["complete"], true);
        items.push(json!({"kind":kind,"id":kind,"title":kind,"sha256":h}));
    }
    let mut push = json!({"op":"push","seq":1,"changes":[{"id":"a","kind":"node","base":rev,"set":{"docs":items}},{"id":"link","kind":"edge","base":0,"set":{"from":"no","to":"a"}}]});
    assert!(t.call(push.clone()).is_err());
    assert!(t.board().nodes[0].docs.is_empty());
    push["changes"].as_array_mut().unwrap().pop();
    t.call(push).unwrap();
    assert_eq!(t.board().nodes[0].docs.len(), 2);
    for data in [image, md] {
        let blob = t
            .call(json!({"op":"get","sha256":docs::hash(&data),"offset":0}))
            .unwrap();
        assert_eq!(blob["bytes"], STANDARD.encode(&data))
    }
    assert!(t
        .call(json!({"op":"get","sha256":docs::hash(b"private"),"offset":0}))
        .is_err());
}

#[test]
fn task_list_order_and_edges_round_trip_with_stable_ids() {
    let t = Library::new();
    let base = t.start();
    let ver = State::load(&t.root).unwrap().boards[&t.b].rows[&format!("board:{}", t.b)].revision;
    let fields = json!({"title":"核对 $x^2$","x":84.0,"y":237.0,"w":337.0,"check":true,"done":false,
        "heatLabel":{"name":"远航","color":"#abc123","fontSize":16},
        "appearance":{"fontSize":22,"fontFamily":"sans","backgroundColor":"#d0ede6"},
        "reminder":{"at":"2026-12-25T09:00:00+08:00","zone":"Asia/Shanghai"}});
    let list = json!({"headers":["时间","事项","备注"],"widths":[88,186,122],
        "rows":[{"id":"row_1","done":true,"cells":[{"text":"09:00"},{"text":"测试"},{"text":"提交"}]}]});
    let req = json!({"op":"push","seq":1,"changes":[
        {"kind":"node","id":"a","base":base,"set":{"checklist":list}},
        {"kind":"node","id":"task","base":0,"set":fields},
        {"kind":"edge","id":"arrow","base":0,"set":{"from":"a","to":"task","directed":true,"label":"接着"}},
        {"kind":"board","id":t.b,"base":ver,"set":{"order":["task","a"]}}]});
    let receipt = t.call(req.clone()).unwrap();
    assert_eq!(receipt["conflicts"], json!([]));
    assert_eq!(t.call(req).unwrap(), receipt);
    let mut b = t.board();
    assert_eq!(b.nodes[0].id, "task");
    assert_eq!(b.nodes[1].extra["checklist"], list);
    assert_eq!(b.edges[0].to, "task");
    let received = t.call(json!({"op":"pull","after":ver})).unwrap();
    assert_eq!(received["rows"].as_array().unwrap().len(), 4);
    let task = &received["rows"][0];
    for (k, v) in fields.as_object().unwrap() {
        assert_eq!(&task["data"][k], v)
    }
    t.call(json!({"op":"ack","cursor":received["cursor"]}))
        .unwrap();
    b.nodes[0].extra.insert("done".into(), json!(true));
    st::save_board(&t.root, &b).unwrap();
    let delta = t
        .call(json!({"op":"pull","after":received["cursor"]}))
        .unwrap();
    assert_eq!(delta["rows"].as_array().unwrap().len(), 1);
    assert_eq!(delta["rows"][0]["data"]["done"], true);
    let deletion = json!({"op":"push","seq":2,"changes":[{"kind":"node","id":"task","base":delta["rows"][0]["rev"],"delete":true}]});
    assert_eq!(t.call(deletion).unwrap()["conflicts"], json!([]));
    assert!(t.board().edges.is_empty());
    let tombstones = t
        .call(json!({"op":"pull","after":delta["cursor"]}))
        .unwrap();
    assert_eq!(
        tombstones["rows"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|row| row["deleted"] == true)
            .count(),
        2
    );
}

#[test]
fn markdown_roundtrip_preserves_original_zoom_and_view_state() {
    let t = Library::new();
    let mut b = t.board();
    b.nodes.clear();
    b.extra.insert(
        "markdownDocument".into(),
        json!({"version":1,"fileName":"笔记.md","original":"# 原稿"}),
    );
    b.extra.insert("folded".into(), json!(["a"]));
    st::save_board(&t.root, &b).unwrap();
    let rev = t.start();
    t.call(json!({"op":"push","seq":1,"changes":[{"kind":"document","id":t.b,"base":rev,"set":{"text":"# 新稿\n\n$x^2$"}}]})).unwrap();
    let b = t.board();
    assert_eq!(b.extra["markdownDocument"]["original"], "# 原稿");
    assert_eq!(b.extra["folded"], json!(["a"]));
    assert_eq!(b.viewport.zoom, 0.4);
    let x = t.call(json!({"op":"pull","after":rev})).unwrap();
    assert_eq!(x["rows"][0]["data"]["text"], "# 新稿\n\n$x^2$");
    assert!(x["rows"][0]["data"].get("original").is_none());
}

#[test]
fn upload_recovery_and_review_after_revocation() {
    let t = Library::new();
    let rev = t.start();
    let bytes = "待审核附件".as_bytes();
    let h = docs::hash(bytes);
    let file = t
        .root
        .join(format!(".lumen-sync/transfer/phone/{}/{h}.part", t.grant));
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(&file, bytes).unwrap();
    assert_eq!(
        t.call(json!({"op":"put","sha256":h,"size":bytes.len()}))
            .unwrap()["complete"],
        true
    );
    assert!(!file.exists());
    let mut b = t.board();
    b.nodes[0].title = "电脑已改过".into();
    st::save_board(&t.root, &b).unwrap();
    let r = t
        .call(
            json!({"op":"push","seq":1,"changes":[{"id":"a","kind":"node","base":rev,
        "set":{"docs":[{"id":"note","kind":"markdown","title":"笔记","sha256":h}]}}]}),
        )
        .unwrap();
    let mut s = State::load(&t.root).unwrap();
    let current = s.boards[&t.b].rows["node:a"].revision;
    s.devices.clear();
    s.commit(&t.root, Files::new()).unwrap();
    assert!(t.call(json!({"op":"hello"})).is_err());
    t.decide(json!({"op":"resolve","board":t.b,"conflict":r["conflicts"][0],"choice":"phone","rev":current})).unwrap();
    assert_eq!(t.board().nodes[0].title, "电脑已改过");
    assert_eq!(t.board().nodes[0].docs[0].title, "笔记");
}
