// QA only. Append to a disposable copy of src-tauri/src/pocket.rs for the Kotlin loopback test.
#[test]
fn phone_roundtrip() {
    let root = std::env::temp_dir().join(st::new_id("phone_test"));
    std::fs::create_dir_all(&root).unwrap();
    let scope = crate::board_operations::scope(&root).unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let mode = std::env::var("POCKET_TEST_TRANSPORT").unwrap_or_default();
    let lists = matches!(mode.as_str(), "lan" | "tailscale");
    let host = if mode == "tailscale" { "100.91.2.3" } else { "10.0.2.2" };
    for success in [true, false] {
        let mut secret = [0; 32];
        SystemRandom::new().fill(&mut secret).unwrap();
        let key = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &secret).unwrap());
        *SESSION.lock().unwrap() = ("test".into(), String::new());
        println!(
            "QR:{}",
            json!({"v":"lumen1","images":1,"host":host,"lists":if lists {1} else {0},
            "transport":if lists {mode.as_str()}else{"lan"},
            "port":port,"key":STANDARD.encode(secret),"scope":scope})
        );
        std::io::stdout().flush().unwrap();
        exchange(
            listener.accept().unwrap().0,
            &key,
            "test",
            &scope,
            || Ok(root.clone()),
            Instant::now(),
        )
        .unwrap();
        let pid = &st::read_index(&root).unwrap().projects[0].id;
        let project = st::read_project(&root, pid).unwrap();
        assert_eq!(project.boards.len(), 1);
        let bid = &project.boards[0].id;
        let board = st::load_board(&root, pid, bid).unwrap();
        assert_eq!(board.nodes.len(), if lists { 3 } else { 2 });
        if lists {
            let list = &board.nodes[2].extra["checklist"];
            assert_eq!(list["rows"][0]["cells"][1]["text"],"买花");
            assert_eq!(list["rows"][0]["done"],true);
        }
        assert_eq!(board.nodes[0].title, "☐ 联调");
        assert_eq!(board.nodes[1].extra["sticker"], true);
        let path = &board.nodes[0].docs[0].path;
        assert_eq!(path, &board.nodes[1].docs[0].path);
        let payload = crate::documents::read_payload(&root, pid, bid, path).unwrap();
        let attachment = payload.attachment.unwrap();
        let asset = attachment.images.values().next().unwrap();
        let png = crate::documents::verified_asset(&root, pid, bid, asset).unwrap();
        if let Some(file) = std::env::var_os("POCKET_TEST_PNG") {
            assert_eq!(png, std::fs::read(file).unwrap());
        }
        if !success {
            assert!(SESSION.lock().unwrap().1.contains("接收失败"));
        }
    }
    std::fs::remove_dir_all(root).unwrap()
}
