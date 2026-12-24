use super::*;
use crate::project_canvas::{self, covers};
use serde_json::json;
use std::path::PathBuf;

struct Library(PathBuf);

impl Library {
    fn new() -> Self {
        let root = std::env::temp_dir().join(storage::new_id("workspace_ai_test"));
        storage::ensure_storage(&root).unwrap();
        Self(root)
    }
    fn read(&self, path: &str) -> Vec<u8> {
        fs::read(self.0.join(path)).unwrap()
    }
}

impl Drop for Library {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn stage(lib: &Library, operations: Value) -> Result<Prepared, String> {
    prepare_at(
        &lib.0,
        json!({"schema":operations::SCHEMA,"operations":operations}),
    )
}

#[test]
fn previews_nested_project_board_graph_tags_cover_and_flow_and_undo_restores_original() {
    let lib = Library::new();
    let folder = storage::create_project(&lib.0, "数理研究").unwrap();
    let parent = lib.read(&format!("{}/project.json", folder.id));
    let before = lib.read("index.json");
    let board = json!({"projectId":"@study","boardId":"@board"});
    let prepared = stage(&lib, json!([
        {"op":"create_project","key":"@study","name":"方程讲义","parentId":folder.id},
        {"op":"create_project","key":"@papers","name":"论文","parentId":folder.id},
        {"op":"project_link","from":"@study","to":"@papers","label":"应用到 $\\nu$"},
        {"op":"create_board","key":"@board","projectId":"@study","name":"求解路径"},
        {"op":"update_board","board":board,"appearance":{"fontFamily":"serif","fontSize":19,"zoomSensitivity":1.25}},
        {"op":"create_node","key":"@topic","board":board,"fields":{"title":"线性方程","color":"#3a9d5d","summary":"# 题目\n\n$\\nu x = f$"}},
        {"op":"create_node","key":"@branch","board":board,"fields":{"title":"代入检验","position":{"x":120,"y":460},"width":320}},
        {"op":"connect_nodes","board":board,"from":"@topic","to":"@branch","label":"检验 $x$","route":{"kind":"bent","control":{"x":240,"y":320}}},
        {"op":"create_node","key":"@step1","board":board,"fields":{"title":"分离系数"}},
        {"op":"create_node","key":"@step2","board":board,"fields":{"title":"求解"}},
        {"op":"set_flow","board":board,"ownerId":"@branch","stepIds":["@step1","@step2"]},
        {"op":"add_markdown","board":board,"nodeId":"@step2","title":"推导","markdown":"## 解\n\n$x=f/\\nu$"},
        {"op":"create_tag","key":"@derived","name":"推导","color":"#21ac69"},
        {"op":"assign_tags","target":{"kind":"node","board":board,"nodeId":"@step2"},"add":["@derived","color_green"]},
        {"op":"set_cover","target":{"kind":"project","projectId":"@study"},"coverId":"celadon-line"},
        {"op":"set_pinned","target":{"kind":"board","board":board},"pinned":true}
    ])).unwrap();
    assert_eq!(lib.read("index.json"), before);
    assert!(!lib.0.join(project_canvas::FILE).exists());
    assert!(latest_at(&lib.0).unwrap().is_none());
    assert_eq!(prepared.plan.changes.len(), 16);
    let applied = commit_at(&lib.0, &prepared).unwrap();
    let work = &applied.destinations[0];
    let bid = applied.destinations[2].board_id.as_deref().unwrap();
    let layout = project_canvas::read(&lib.0, &storage::read_index(&lib.0).unwrap()).unwrap();
    assert_eq!(layout.parent(&work.project_id), Some(folder.id.as_str()));
    assert_eq!(
        layout.relations()[0].label.as_deref(),
        Some("应用到 $\\nu$")
    );
    assert_eq!(layout.pins[&format!("{}/{bid}", work.project_id)], true);
    let mut board = storage::load_board(&lib.0, &work.project_id, bid).unwrap();
    assert_eq!(board.name, "求解路径");
    assert_eq!(board.extra["appearance"]["zoomSensitivity"], 1.25);
    assert_eq!(board.nodes.len(), 4);
    assert_eq!(board.edges.len(), 2);
    assert_eq!(board.edges[0].extra["route"]["kind"], "bent");
    assert_eq!(
        board.nodes[1].extra["flow"]["nodeIds"],
        json!([board.nodes[2].id, board.nodes[3].id])
    );
    assert_eq!(board.edges[1].from, board.nodes[2].id);
    assert_eq!(board.edges[1].to, board.nodes[3].id);
    assert_eq!(board.nodes[2].extra["flowOwnerId"], board.nodes[1].id);
    let body_path = board.nodes[0].docs[0].path.as_str();
    assert_eq!(
        documents::read_payload(&lib.0, &work.project_id, bid, body_path)
            .unwrap()
            .markdown,
        "# 题目\n\n$\\nu x = f$"
    );
    assert!(layout
        .tags
        .assigned(&format!("{}/{bid}/{}", work.project_id, board.nodes[3].id))
        .unwrap()
        .contains("color_green"));
    assert_eq!(
        covers::read(&lib.0).unwrap()[&work.project_id],
        "celadon-line"
    );
    let query = serde_json::from_value(
        json!({"kind":"nodes","board":{"projectId":work.project_id,"boardId":bid}}),
    )
    .unwrap();
    assert!(read::read_at(&lib.0, query, false).is_err());
    assert_eq!(latest_at(&lib.0).unwrap().unwrap().id, applied.id);
    board.viewport.x += 123.0;
    storage::save_board(&lib.0, &board).unwrap();
    undo_at(&lib.0, &applied.id).unwrap();
    assert_eq!(lib.read("index.json"), before);
    assert_eq!(lib.read(&format!("{}/project.json", folder.id)), parent);
    assert!(!lib.0.join(&work.project_id).exists());
    assert!(!lib.0.join(covers::FILE).exists());
    assert!(!lib.0.join(project_canvas::FILE).exists());
    assert!(latest_at(&lib.0).unwrap().is_none());
}

#[test]
fn markdown_revisions_original_and_cross_board_images_survive_batch_and_undo() {
    let lib = Library::new();
    let project = storage::create_project(&lib.0, "合成项目").unwrap();
    let b = storage::create_board(&lib.0, &project.id, "合成白板").unwrap();
    let initial = json!({"projectId":project.id,"boardId":b.id});
    let first = stage(&lib, json!([
        {"op":"create_node","key":"@n","board":initial,"fields":{"title":"旧标题","summary":"旧问题"}},
        {"op":"add_markdown","board":initial,"nodeId":"@n","title":"原文","markdown":"旧正文\r\n"}
    ])).unwrap();
    let first = commit_at(&lib.0, &first).unwrap();
    let mut original = storage::load_board(&lib.0, &project.id, &b.id).unwrap();
    let mark = original.nodes[0].docs[0].clone();
    let base = format!("{}/{}", project.id, b.id);
    let image = documents::prepare_image(
        STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jA+wAAAAASUVORK5CYII=").unwrap(),
        "合成图".into(),
    ).unwrap();
    for (path, bytes) in image.files {
        sync::atomic_bytes(&lib.0.join(format!("{base}/{path}")), &bytes).unwrap();
    }
    let image_id = draft::resources::doc_id(&image.reference.path);
    original.nodes[0].docs.push(image.reference);
    storage::save_board(&lib.0, &original).unwrap();
    let original_board = lib.read(&format!("{base}/board.json"));
    let original_doc = lib.read(&format!("{base}/{}", mark.path));
    let id = &original.nodes[0].id;
    let target = json!({"projectId":project.id,"boardId":"@copy"});
    let mut prepared = stage(&lib, json!([
        {"op":"update_node","board":initial,"nodeId":id,"fields":{"title":"新标题","summary":"新问题"}},
        {"op":"edit_markdown","board":initial,"nodeId":id,"documentId":draft::resources::doc_id(&mark.path),"revision":documents::hash(&original_doc),"markdown":"新正文"},
        {"op":"create_board","key":"@copy","projectId":project.id,"name":"复用图片"},
        {"op":"create_node","key":"@image","board":target,"fields":{}},
        {"op":"attach_document","board":target,"sourceBoard":initial,"fromNodeId":id,"toNodeId":"@image","documentId":image_id},
        {"op":"arrange_nodes","board":target,"nodeIds":["@image"],"direction":"down","spacing":"airy","reason":"留出阅读图片的空间"}
    ])).unwrap();
    let job = &prepared.plan.layout_jobs[0];
    let image_source = job
        .documents
        .values()
        .next()
        .unwrap()
        .source
        .as_ref()
        .unwrap();
    assert_eq!(image_source.board_id, b.id);
    let measured = measured_layout(job, json!({"x":120,"y":120,"w":280,"h":280}));
    super::layout::place(&lib.0, &mut prepared, vec![measured]).unwrap();
    let changed = commit_at(&lib.0, &prepared).unwrap();
    let new_id = changed.destinations[0].board_id.as_deref().unwrap();
    let new = storage::load_board(&lib.0, &project.id, new_id).unwrap();
    assert!(new.nodes[0].title.is_empty());
    let raw = lib.read(&format!(
        "{}/{}/{}",
        project.id, new_id, new.nodes[0].docs[0].path
    ));
    let image_assets = documents::dependencies(&raw).unwrap();
    assert!(!image_assets.is_empty());
    documents::verified_asset(&lib.0, &project.id, new_id, &image_assets[0]).unwrap();
    let history = format!(
        "{base}/.document-history/{}/original.md",
        documents::hash(mark.path.as_bytes())
    );
    assert_eq!(lib.read(&history), original_doc);
    assert_eq!(
        lib.read(&format!("{base}/{}", mark.path)),
        "新正文".as_bytes()
    );
    undo_at(&lib.0, &changed.id).unwrap();
    assert_eq!(lib.read(&format!("{base}/board.json")), original_board);
    assert_eq!(lib.read(&format!("{base}/{}", mark.path)), original_doc);
    assert_eq!(latest_at(&lib.0).unwrap().unwrap().id, first.id);
    assert!(!lib
        .0
        .join(format!("{}/{new_id}/board.json", project.id))
        .exists());
}

fn measured_layout(job: &super::layout::LayoutJob, bounds: Value) -> super::layout::MeasuredLayout {
    let nodes: serde_json::Map<_, _> = job
        .nodes
        .iter()
        .map(|node| (node.id.clone(), bounds.clone()))
        .collect();
    serde_json::from_value(json!({"projectId":job.project_id,"boardId":job.board_id,"nodes":nodes}))
        .unwrap()
}

#[test]
fn measured_workspace_arrangement_is_required_before_apply_and_undo_restores_positions() {
    let lib = Library::new();
    let p = storage::create_project(&lib.0, "布局验收").unwrap();
    let b = storage::create_board(&lib.0, &p.id, "合成题目").unwrap();
    let board = json!({"projectId":p.id,"boardId":b.id});
    let original = stage(&lib, json!([
        {"op":"create_node","key":"@old","board":board,"fields":{"title":"原位置","position":{"x":0,"y":0},"height":100}},
    ])).unwrap();
    commit_at(&lib.0, &original).unwrap();
    let board_path = format!("{}/{}/board.json", p.id, b.id);
    let original_bytes = lib.read(&board_path);
    let mut prepared = stage(&lib, json!([
        {"op":"create_node","key":"@root","board":board,"fields":{"title":"=={#FFF146}核心==","color":"#345FA8"}},
        {"op":"create_node","key":"@step","board":board,"fields":{"title":"分支"}},
        {"op":"add_markdown","board":board,"nodeId":"@step","title":"公式","markdown":"$x^2+y^2$"},
        {"op":"connect_nodes","board":board,"from":"@root","to":"@step"},
        {"op":"arrange_nodes","board":board,"nodeIds":["@root","@step"],"direction":"right","spacing":"balanced","reason":"先核心再看证据"},
    ])).unwrap();
    assert!(commit_at(&lib.0, &prepared).is_err());
    assert_eq!(lib.read(&board_path), original_bytes);
    let job = &prepared.plan.layout_jobs[0];
    assert_eq!(job.nodes.len(), 2);
    assert_eq!(job.documents.values().next().unwrap().markdown, "$x^2+y^2$");
    let overlapping = measured_layout(job, json!({"x":500,"y":40,"w":260,"h":75}));
    assert!(super::layout::place(&lib.0, &mut prepared, vec![overlapping]).is_err());
    let job = &prepared.plan.layout_jobs[0];
    let id = job.nodes[0].id.clone();
    let nodes = json!({ (id.clone()): {"x":500,"y":40,"w":260,"h":75}, (job.nodes[1].id.clone()): {"x":870,"y":40,"w":410,"h":217} });
    let measured =
        serde_json::from_value(json!({"projectId":p.id,"boardId":b.id,"nodes":nodes})).unwrap();
    super::layout::place(&lib.0, &mut prepared, vec![measured]).unwrap();
    assert_eq!(prepared.plan.layouts.len(), 1);
    assert_eq!(lib.read(&board_path), original_bytes);
    let applied = commit_at(&lib.0, &prepared).unwrap();
    let state = storage::load_board(&lib.0, &p.id, &b.id).unwrap();
    assert_eq!(state.nodes[0].x, 0.0);
    assert_eq!(state.nodes[0].y, 0.0);
    let root = state.nodes.iter().find(|node| node.id == id).unwrap();
    assert_eq!((root.x, root.y, root.w), (500.0, 40.0, 260.0));
    assert_eq!(root.color.as_deref(), Some("#345FA8"));
    assert_eq!(root.title, "=={#FFF146}核心==");
    undo_at(&lib.0, &applied.id).unwrap();
    assert_eq!(lib.read(&board_path), original_bytes);
}

#[test]
fn invalid_batches_and_stale_preview_leave_original_bytes_intact() {
    let lib = Library::new();
    let p = storage::create_project(&lib.0, "原项目").unwrap();
    let before = lib.read("index.json");
    for invalid in [
        json!([{"op":"create_project","key":"@new","name":"不应创建"},{"op":"move_project","projectId":"@new","parentId":"@new"}]),
        json!([{"op":"move_project","projectId":p.id}]),
        json!([{"op":"remove_project","projectId":"../escape"}]),
        json!([{"op":"create_project","key":"@new","name":"不应创建","extra":"invalid"}]),
        json!([{"op":"create_board","key":"@b","name":"无项目","projectId":"@missing"}]),
    ] {
        assert!(stage(&lib, invalid).is_err());
        assert_eq!(lib.read("index.json"), before);
    }
    let draft = stage(
        &lib,
        json!([{"op":"rename_project","projectId":p.id,"name":"计划改名"}]),
    )
    .unwrap();
    storage::rename_project(&lib.0, &p.id, "用户稍后手动改名").unwrap();
    let newer = lib.read("index.json");
    assert!(commit_at(&lib.0, &draft).is_err());
    assert_eq!(lib.read("index.json"), newer);
    assert!(latest_at(&lib.0).unwrap().is_none());
}

#[test]
fn removal_preserves_board_and_undo_checks_later_edits() {
    let lib = Library::new();
    let parent = storage::create_project(&lib.0, "父项目").unwrap();
    let child = project_canvas::create_child(&lib.0, "子项目", &parent.id).unwrap();
    let b = storage::create_board(&lib.0, &child.id, "原白板").unwrap();
    let path = format!("{}/{}/board.json", child.id, b.id);
    let original_board = lib.read(&path);
    assert!(stage(&lib, json!([{"op":"remove_project","projectId":parent.id}])).is_err());
    let before = lib.read("index.json");
    let layout = lib.read(project_canvas::FILE);
    let draft = stage(
        &lib,
        json!([{"op":"remove_project","projectId":parent.id,"includeChildren":true}]),
    )
    .unwrap();
    let receipt = commit_at(&lib.0, &draft).unwrap();
    assert!(storage::read_index(&lib.0).unwrap().projects.is_empty());
    assert_eq!(lib.read(&path), original_board);
    undo_at(&lib.0, &receipt.id).unwrap();
    assert_eq!(lib.read("index.json"), before);
    assert_eq!(lib.read(project_canvas::FILE), layout);
    let draft = stage(&lib, json!([{"op":"update_board","board":{"projectId":child.id,"boardId":b.id},"name":"测试重命名"}])).unwrap();
    let receipt = commit_at(&lib.0, &draft).unwrap();
    let mut edited = storage::load_board(&lib.0, &child.id, &b.id).unwrap();
    edited.viewport.x = 80.0;
    storage::save_board(&lib.0, &edited).unwrap();
    undo_at(&lib.0, &receipt.id).unwrap();
    let restored = storage::load_board(&lib.0, &child.id, &b.id).unwrap();
    assert_eq!(restored.name, "原白板");
    assert_eq!(restored.viewport.x, 80.0);
    let draft = stage(&lib, json!([{"op":"update_board","board":{"projectId":child.id,"boardId":b.id},"name":"再次重命名"}])).unwrap();
    let receipt = commit_at(&lib.0, &draft).unwrap();
    let mut edited = storage::load_board(&lib.0, &child.id, &b.id).unwrap();
    edited
        .extra
        .insert("appearance".into(), json!({"fontSize":22}));
    storage::save_board(&lib.0, &edited).unwrap();
    let edited = lib.read(&path);
    assert!(undo_at(&lib.0, &receipt.id).is_err());
    assert_eq!(lib.read(&path), edited);
}

#[test]
fn native_transaction_reverts_created_files_and_removals_together() {
    let lib = Library::new();
    let source = lib.read("index.json");
    fs::write(lib.0.join("z-file"), "already a regular file").unwrap();
    let changes = BTreeMap::from([
        ("a-new".into(), Some(vec![1])),
        ("index.json".into(), None),
        ("z-file/impossible".into(), Some(vec![2])),
    ]);
    assert!(sync::transaction_changes(&lib.0, changes).is_err());
    assert_eq!(lib.read("index.json"), source);
    assert!(!lib.0.join("a-new").exists());
    assert_eq!(lib.read("z-file"), b"already a regular file");
}

#[test]
fn checklist_row_aliases_follow_moves_and_never_escape_a_list_or_transaction() {
    let lib = Library::new();
    let project = storage::create_project(&lib.0, "演练").unwrap();
    let b = storage::create_board(&lib.0, &project.id, "周末").unwrap();
    let path = storage::board_file(&lib.0, &project.id, &b.id);
    let before = fs::read(&path).unwrap();
    let board = json!({"projectId":project.id,"boardId":b.id});
    let ops = json!([
        {"op":"create_node","key":"@list","board":board,"fields":{"title":"分工"}},
        {"op":"create_node","key":"@task","board":board,"fields":{"title":"借望远镜"}},
        {"op":"edit_node","board":board,"nodeId":"@list","change":{"kind":"create_list","headers":["备注"],"rows":[["集合"],["带望远镜"]],"rowKeys":["@a","@b"]}},
        {"op":"edit_node","board":board,"nodeId":"@list","change":{"kind":"row","rowId":"@b","action":"move","index":0}},
        {"op":"edit_node","board":board,"nodeId":"@list","change":{"kind":"row","rowId":"@a","action":"update","done":true}},
        {"op":"edit_node","board":board,"nodeId":"@list","change":{"kind":"annotate","source":"cell","rowId":"@b","column":0,"quote":"望远镜","connectTo":"@task","label":"提前准备"}}
    ]);
    for keys in [json!(["@a","@a"]), json!(["@a"]), json!(["@a","bad"])] {
        let mut bad = ops.clone();
        bad[2]["change"]["rowKeys"] = keys;
        assert!(stage(&lib,bad).is_err());
    }
    let mut wrong = ops.clone();
    wrong[4]["nodeId"] = json!("@task");
    assert!(stage(&lib,wrong).is_err());
    let prepared = stage(&lib,ops).unwrap();
    assert_eq!(fs::read(&path).unwrap(), before);
    let applied = commit_at(&lib.0, &prepared).unwrap();
    let saved = storage::load_board(&lib.0, &project.id, &b.id).unwrap();
    let list = &saved.nodes[0];
    let rows = &list.extra["checklist"]["rows"];
    assert_eq!(rows[1]["done"], true);
    assert_eq!(rows[0]["done"], false);
    assert_ne!(rows[0]["id"], "@b");
    let mark = &list.extra["marks"][0];
    assert_eq!(mark["cell"]["rowId"], rows[0]["id"]);
    assert_eq!(mark["offset"], 1);
    assert_eq!(saved.edges[0].to, saved.nodes[1].id);
    assert!(stage(&lib,json!([
        {"op":"edit_node","board":board,"nodeId":list.id,"change":{"kind":"row","rowId":"@b","action":"update","done":true}}
    ])).is_err());
    undo_at(&lib.0,&applied.id).unwrap();
    assert_eq!(fs::read(&path).unwrap(),before);
}

#[test]
fn node_edits_are_scoped_previewed_and_reversible() {
    let lib = Library::new();
    let folder = storage::create_project(&lib.0, "工作区节点").unwrap();
    let b = storage::create_board(&lib.0, &folder.id, "追踪").unwrap();
    let path = storage::board_file(&lib.0, &folder.id, &b.id);
    let before = fs::read(&path).unwrap();
    let board = json!({"projectId":folder.id,"boardId":b.id});
    let prepared=stage(&lib,json!([
        {"op":"create_node","key":"@a","board":board,"fields":{"title":"周二联调"}},
        {"op":"create_node","key":"@b","board":board,"fields":{"title":"进度"}},
        {"op":"edit_node","board":board,"nodeId":"@a","change":{"kind":"task","done":true}},
        {"op":"edit_node","board":board,"nodeId":"@b","change":{"kind":"create_list","rows":[["12:00","确认两端","等反馈"]]}},
        {"op":"edit_node","board":board,"nodeId":"@a","change":{"kind":"annotate","quote":"联调","connectTo":"@b"}}
    ])).unwrap();
    assert_eq!(fs::read(&path).unwrap(), before);
    assert_eq!(prepared.plan.changes.len(), 5);
    let applied = commit_at(&lib.0, &prepared).unwrap();
    let saved = storage::load_board(&lib.0, &folder.id, &b.id).unwrap();
    assert_eq!(saved.edges[0].to, saved.nodes[1].id);
    let query = || {
        serde_json::from_value(
            json!({"kind":"node_details","board":board,"nodeId":saved.nodes[1].id}),
        )
        .unwrap()
    };
    assert!(read::read_at(&lib.0, query(), false).is_err());
    let details = serde_json::to_value(read::read_at(&lib.0, query(), true).unwrap()).unwrap();
    assert_eq!(
        details["data"]["checklist"]["rows"][0]["cells"][1]["text"],
        "确认两端"
    );
    let matches =
        serde_json::from_value(json!({"kind":"nodes","board":board,"query":"反馈"})).unwrap();
    let results = serde_json::to_value(read::read_at(&lib.0, matches, true).unwrap()).unwrap();
    assert!(results["data"].to_string().contains(&saved.nodes[1].id));
    undo_at(&lib.0, &applied.id).unwrap();
    assert_eq!(fs::read(&path).unwrap(), before);
}

#[test]
fn node_edits_copy_rich_record_between_boards_and_undo_only_the_copy() {
    let lib = Library::new();
    let p = storage::create_project(&lib.0, "归整").unwrap().id;
    let a = storage::create_board(&lib.0, &p, "收件箱").unwrap().id;
    let b = storage::create_board(&lib.0, &p, "归档").unwrap().id;
    let source = json!({"projectId":p,"boardId":a});
    let target = json!({"projectId":p,"boardId":b});
    let seed=stage(&lib,json!([
        {"op":"create_node","board":source,"key":"@task","fields":{"title":"随手记","summary":"说明"}},
        {"op":"add_markdown","board":source,"nodeId":"@task","title":"原稿","markdown":"原文"},
        {"op":"edit_node","board":source,"nodeId":"@task","change":{"kind":"create_list","headers":["要点"],"rows":[["重点"]]}},
        {"op":"assign_tags","target":{"kind":"node","board":source,"nodeId":"@task"},"add":["color_green"]}
    ])).unwrap();
    commit_at(&lib.0, &seed).unwrap();
    let mut f = storage::load_board(&lib.0, &p, &a).unwrap();
    let row = f.nodes[0].extra["checklist"]["rows"][0]["id"].clone();
    f.nodes[0].extra.get_mut("checklist").unwrap()["rows"][0]["cells"][0]["image"] =
        json!("opaque image");
    f.nodes[0]
        .extra
        .insert("pocketId".into(), json!("origin_phone_only"));
    f.nodes[0].extra.insert(
        "marks".into(),
        json!([{"id":"original","quote":"重点","points":[],"cell":{"rowId":row,"column":0}}]),
    );
    storage::save_board(&lib.0, &f).unwrap();
    let read = |id: &str| fs::read(storage::board_file(&lib.0, &p, id)).unwrap();
    let original = read(&a);
    let before = read(&b);
    let copy=stage(&lib,json!([
        {"op":"copy_node","sourceBoard":source,"board":target,"nodeId":f.nodes[0].id,"key":"@copy"},
        {"op":"edit_node","board":target,"nodeId":"@copy","change":{"kind":"heat_label","name":"归档"}}
    ])).unwrap();
    assert_eq!(read(&b), before);
    let receipt = commit_at(&lib.0, &copy).unwrap();
    let saved = storage::load_board(&lib.0, &p, &b).unwrap();
    let node = &saved.nodes[0];
    assert_ne!(node.id, f.nodes[0].id);
    assert!(!node.extra.contains_key("pocketId"));
    let copy_row = &node.extra["checklist"]["rows"][0];
    assert_ne!(copy_row["id"], row);
    assert_eq!(copy_row["cells"][0]["image"], "opaque image");
    assert_eq!(node.extra["marks"][0]["cell"]["rowId"], copy_row["id"]);
    assert_ne!(node.extra["marks"][0]["id"], "original");
    let layout = project_canvas::read(&lib.0, &storage::read_index(&lib.0).unwrap()).unwrap();
    assert!(layout
        .tags
        .assigned(&format!("{p}/{b}/{}", node.id))
        .unwrap()
        .contains("color_green"));
    let doc = node.docs.iter().find(|d| d.title == "原稿").unwrap();
    assert_eq!(
        documents::read_payload(&lib.0, &p, &b, &doc.path)
            .unwrap()
            .markdown,
        "原文"
    );
    assert_eq!(read(&a), original);
    undo_at(&lib.0, &receipt.id).unwrap();
    assert_eq!(read(&b), before);
    assert_eq!(read(&a), original);
}

#[test]
fn node_edits_fit_verified_picture_and_undo_without_leaking_image_bytes() {
    let lib = Library::new();
    let p = storage::create_project(&lib.0, "图片测试").unwrap().id;
    let b = storage::create_board(&lib.0, &p, "清单").unwrap().id;
    let board = json!({"projectId":p,"boardId":b});
    let seed = stage(&lib, json!([
        {"op":"create_node","board":board,"key":"@list","fields":{"title":"行程"}},
        {"op":"edit_node","board":board,"nodeId":"@list","change":{"kind":"create_list","headers":["凭据"],"widths":[65],"rows":[["车票"]]}}
    ])).unwrap();
    commit_at(&lib.0, &seed).unwrap();
    let mut original = storage::load_board(&lib.0, &p, &b).unwrap();
    let png = include_bytes!("../../icons/128x128.png");
    let image = documents::prepare_image(png.to_vec(), "隔离图片".into()).unwrap();
    for (path, bytes) in image.files {
        sync::atomic_bytes(&lib.0.join(format!("{p}/{b}/{path}")), &bytes).unwrap();
    }
    let node = &mut original.nodes[0];
    let id = node.id.clone();
    let row = node.extra["checklist"]["rows"][0]["id"].clone();
    let index = node.docs.len();
    node.docs.push(image.reference);
    storage::save_board(&lib.0, &original).unwrap();
    let path = storage::board_file(&lib.0, &p, &b);
    let before = fs::read(&path).unwrap();
    let plan = stage(&lib, json!([
        {"op":"edit_node","board":board,"nodeId":id,"change":{"kind":"cell","column":0,"rowId":row,"image":{"nodeId":id,"docIndex":index}}}
    ])).unwrap();
    assert!(!serde_json::to_string(&plan.plan)
        .unwrap()
        .contains("base64"));
    let receipt = commit_at(&lib.0, &plan).unwrap();
    let saved = storage::load_board(&lib.0, &p, &b).unwrap();
    let list = &saved.nodes[0].extra["checklist"];
    assert_eq!(list["widths"][0].as_f64(), Some(148.));
    assert_eq!(list["rows"][0]["height"].as_f64(), Some(164.));
    assert_eq!(list["rows"][0]["cells"][0]["text"], "车票");
    let data = list["rows"][0]["cells"][0]["image"].as_str().unwrap();
    assert_eq!(
        STANDARD
            .decode(data.strip_prefix("data:image/png;base64,").unwrap())
            .unwrap(),
        png.as_slice()
    );
    undo_at(&lib.0, &receipt.id).unwrap();
    assert_eq!(fs::read(&path).unwrap(), before);
}

#[test]
fn branch_copy_preserves_topology_flow_and_ink_then_undo_restores_both_boards() {
    let lib = Library::new();
    let p = storage::create_project(&lib.0, "分支").unwrap().id;
    let a = storage::create_board(&lib.0, &p, "源").unwrap().id;
    let b = storage::create_board(&lib.0, &p, "目标").unwrap().id;
    let source = json!({"projectId":p,"boardId":a});
    let target = json!({"projectId":p,"boardId":b});
    let seed=stage(&lib,json!([
        {"op":"create_node","board":source,"key":"@root","fields":{"title":"原文","position":{"x":10,"y":20}}},
        {"op":"create_node","board":source,"key":"@next","fields":{"title":"分支","position":{"x":300,"y":20}}},
        {"op":"create_node","board":source,"key":"@end","fields":{"title":"回路"}},
        {"op":"create_node","board":source,"key":"@other","fields":{"title":"另一个入口"}},
        {"op":"create_node","board":source,"key":"@one","fields":{"title":"第一步"}},
        {"op":"create_node","board":source,"key":"@two","fields":{"title":"第二步"}},
        {"op":"set_flow","board":source,"ownerId":"@next","stepIds":["@one","@two"]},
        {"op":"add_markdown","board":source,"nodeId":"@two","title":"原稿","markdown":"不可覆盖"},
        {"op":"assign_tags","target":{"kind":"node","board":source,"nodeId":"@two"},"add":["color_green"]},
        {"op":"connect_nodes","board":source,"from":"@root","to":"@next","label":"起点","route":{"kind":"bent","control":{"x":40,"y":90}}},
        {"op":"connect_nodes","board":source,"from":"@next","to":"@end"},
        {"op":"connect_nodes","board":source,"from":"@end","to":"@root"},
        {"op":"connect_nodes","board":source,"from":"@other","to":"@root"}
    ])).unwrap();
    commit_at(&lib.0, &seed).unwrap();
    let mut old = storage::load_board(&lib.0, &p, &a).unwrap();
    old.nodes[0].extra.insert(
        "marks".into(),
        json!([{"id":"ink_old","quote":"原文","points":[]}]),
    );
    old.edges
        .iter_mut()
        .find(|e| e.label.as_deref() == Some("起点"))
        .unwrap()
        .extra
        .insert("origin".into(), json!({"key":"ink_old","y":0.2}));
    let mut link = old.edges.last().unwrap().clone();
    link.id = "undirected".to_owned();
    link.from = old.nodes[0].id.clone();
    link.to = old.nodes[2].id.clone();
    link.directed = false;
    old.edges.push(link);
    storage::save_board(&lib.0, &old).unwrap();
    let raw = |id: &str| fs::read(storage::board_file(&lib.0, &p, id)).unwrap();
    let originals = (raw(&a), raw(&b));
    let plan=stage(&lib,json!([
        {"op":"copy_branch","sourceBoard":source,"board":target,"nodeId":old.nodes[0].id,"key":"@clone","position":{"x":110,"y":220}},
        {"op":"update_node","board":target,"nodeId":"@clone","fields":{"color":"#e0503a"}}
    ])).unwrap();
    assert_eq!((&raw(&a), &raw(&b)), (&originals.0, &originals.1));
    let receipt = commit_at(&lib.0, &plan).unwrap();
    let out = storage::load_board(&lib.0, &p, &b).unwrap();
    assert_eq!(out.nodes.len(), 5);
    assert_eq!(out.edges.len(), 5);
    assert!(out.edges.iter().any(|e| !e.directed));
    assert!(out
        .nodes
        .iter()
        .all(|n| old.nodes.iter().all(|o| o.id != n.id)));
    assert_eq!(out.nodes[1].x, 400.);
    assert_eq!(
        out.nodes[1].extra["flow"]["nodeIds"],
        json!([out.nodes[3].id, out.nodes[4].id])
    );
    assert_eq!(out.nodes[4].extra["flowOwnerId"], out.nodes[1].id);
    let line = out
        .edges
        .iter()
        .find(|e| e.label.as_deref() == Some("起点"))
        .unwrap();
    assert_eq!(
        line.extra["origin"]["key"],
        out.nodes[0].extra["marks"][0]["id"]
    );
    assert_ne!(line.extra["origin"]["key"], "ink_old");
    assert_eq!(line.extra["route"]["control"]["x"].as_f64(), Some(140.));
    assert_eq!(line.extra["route"]["control"]["y"].as_f64(), Some(290.));
    for edge in &out.edges {
        assert!(
            out.nodes.iter().any(|n| n.id == edge.from)
                && out.nodes.iter().any(|n| n.id == edge.to)
        );
        assert!(old.edges.iter().all(|o| o.id != edge.id));
    }
    let doc = out.nodes[4]
        .docs
        .iter()
        .find(|d| d.title == "原稿")
        .unwrap();
    assert_eq!(
        documents::read_payload(&lib.0, &p, &b, &doc.path)
            .unwrap()
            .markdown,
        "不可覆盖"
    );
    assert_eq!(raw(&a), originals.0);
    undo_at(&lib.0, &receipt.id).unwrap();
    assert_eq!((raw(&a), raw(&b)), originals);
}

#[test]
fn local_tool_scope_denies_foreign_reads_writes_and_indirect_sources() {
    let a = json!({"projectId":"p","boardId":"a"});
    let b = json!({"projectId":"p","boardId":"b"});
    let bound: BoardRef = serde_json::from_value(a.clone()).unwrap();
    let check = |ops: Value| {
        current::check_batch(
            &bound,
            &serde_json::from_value(json!({"schema":operations::SCHEMA,"operations":ops})).unwrap(),
        )
    };
    for op in [
        json!({"op":"attach_document","board":a,"sourceBoard":b,"fromNodeId":"x","toNodeId":"y","documentId":"z"}),
        json!({"op":"copy_branch","board":a,"sourceBoard":b,"nodeId":"x","key":"@root"}),
        json!({"op":"remove_node","board":b,"nodeId":"x"}),
        json!({"op":"assign_tags","target":{"kind":"node","board":b,"nodeId":"n"},"add":["color_green"]}),
        json!({"op":"remove_project","projectId":"p"}),
        json!({"op":"remove_board","board":a}),
        json!({"op":"create_tag","key":"@t","name":"无关联","color":"#112233"}),
        json!({"op":"edit_tag","tagId":"t","name":"全局改名"}),
    ] {
        assert!(check(json!([{"op":"update_board","board":a,"name":"本板"},op])).is_err());
    }
    assert!(check(json!([
        {"op":"create_tag","key":"@t","name":"本板相关","color":"#112233"},
        {"op":"assign_tags","target":{"kind":"board","board":a},"add":["@t"]},
        {"op":"update_edge","board":a,"edgeId":"line","label":"连线"},
        {"op":"edit_markdown","board":a,"nodeId":"a","documentId":"doc","revision":"rev","markdown":"稿件"}
    ])).is_ok());
    for q in [
        json!({"kind":"projects"}),
        json!({"kind":"boards","projectId":"p"}),
        json!({"kind":"attachments","board":b,"nodeId":"z"}),
    ] {
        assert!(current::check_read(&bound, &serde_json::from_value(q).unwrap()).is_err());
    }
}

#[test]
fn section_plan_preserves_original_rejects_stale_writes_and_undo_restores_bytes() {
    let lib = Library::new();
    let p = storage::create_project(&lib.0, "文档").unwrap().id;
    let b = storage::create_board(&lib.0, &p, "原稿").unwrap().id;
    let board = json!({"projectId":p,"boardId":b});
    let original = "# 中文\r\n初稿\r\n############################## 细节\r\n$x$\r\n";
    let mut base = storage::load_board(&lib.0, &p, &b).unwrap();
    base.extra.insert(
        "markdownDocument".into(),
        json!({"version":1,"fileName":"文稿.md","original":original}),
    );
    base.extra
        .insert("markdownBridgeTransferId".into(), json!("bridge1"));
    storage::save_board(&lib.0, &base).unwrap();
    let raw = || fs::read(storage::board_file(&lib.0, &p, &b)).unwrap();
    let before = raw();
    let rev = sync::board_revision(&lib.0, &p, &b).unwrap();
    let i = original.find("初稿").unwrap();
    let op = json!({"op":"replace_sections","board":board,"revision":rev,"start":i,"end":i+"初稿".len(),"replacement":"新稿","summary":"改写 中文"});
    assert!(stage(
        &lib,
        json!([op,{"op":"create_node","board":board,"key":"@n","fields":{"title":"禁止图编辑"}}])
    )
    .is_err());
    let plan = stage(&lib, json!([op])).unwrap();
    assert_eq!(raw(), before);
    assert_eq!(plan.plan.changes[0].before.as_deref(), Some("初稿"));
    let receipt = commit_at(&lib.0, &plan).unwrap();
    let saved = storage::load_board(&lib.0, &p, &b).unwrap();
    assert_eq!(saved.extra["markdownDocument"]["original"], original);
    assert_eq!(
        saved.extra["markdownDocument"]["edited"],
        original.replace("初稿", "新稿")
    );
    assert_eq!(saved.extra["markdownBridgeTransferId"], "bridge1");
    assert!(stage(&lib, json!([op])).is_err());
    undo_at(&lib.0, &receipt.id).unwrap();
    assert_eq!(raw(), before);
}
