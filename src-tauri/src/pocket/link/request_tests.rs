use super::*;

impl Library {
    fn local(&self, mut q: Value) -> Res<Value> {
        q["board"] = json!(self.b);
        q["grant"] = json!(self.grant);
        requests::control(
            &self.root,
            &mut State::load(&self.root)?,
            &Catalog::read(&self.root)?,
            "phone",
            &q,
            true,
        )
    }
    fn negotiate(&self) {
        let h = self
            .call(json!({"op":"hello","features":["sync_request"]}))
            .unwrap();
        assert!(h["caps"]
            .as_array()
            .unwrap()
            .contains(&json!("sync_request")));
        assert!(h["syncRequests"].is_array());
    }
    fn questions(&self) -> Value {
        requests::questions(
            &State::load(&self.root).unwrap(),
            &Catalog::read(&self.root).unwrap(),
        )
    }
    fn blocked(&self) {
        for op in ["accept", "pull", "push", "put", "get"] {
            let error = self.call(json!({"op":op,"after":0,"seq":2})).unwrap_err();
            assert!(error.contains("确认本次同步"), "{op}: {error}");
        }
    }
}

#[test]
fn phone_wait_later_restart_refuse_and_do_not_downgrade() {
    let t = Library::new();
    let q = json!({"op":"request_sync","requestId":"phone-1"});
    t.start();
    assert!(t.hello().get("syncRequests").is_none());
    assert!(t.call(q.clone()).is_err());
    t.negotiate();
    t.blocked();
    let r = t.call(q.clone()).unwrap();
    assert_eq!(r["request"]["from"], "phone");
    assert_eq!(r["request"]["board"], t.b);
    assert_eq!(r["request"]["grant"], t.grant);
    assert_eq!(r["request"]["state"], "pending");
    assert_eq!(t.hello()["syncRequests"], json!([r["request"]]));
    assert_eq!(t.call(q.clone()).unwrap(), r);
    assert_eq!(t.questions()[0]["later"], false);
    let answer = json!({"op":"answer_sync","requestId":"phone-1","accept":true});
    assert!(t.call(answer.clone()).is_err());
    assert!(t
        .call(json!({"op":"finish_sync","requestId":"phone-1"}))
        .is_err());
    t.local(json!({"op":"later_sync","requestId":"phone-1"}))
        .unwrap();
    assert_eq!(t.questions()[0]["later"], true);
    assert_eq!(t.call(q.clone()).unwrap(), r);
    t.blocked();
    let no = json!({"op":"answer_sync","requestId":"phone-1","accept":false});
    assert_eq!(t.local(no.clone()).unwrap()["request"]["state"], "declined");
    assert_eq!(t.local(no).unwrap(), t.call(q).unwrap());
    assert!(t.local(answer).is_err());
    assert_eq!(t.questions(), json!([]));
    t.blocked();
    assert_eq!(t.board().nodes[0].title, "原文");
}

#[test]
fn mac_request_scoped_one_round_replay_and_sealed_ack() {
    let t = Library::new();
    t.negotiate();
    let base = t.start();
    let req = json!({"op":"request_sync","requestId":"mac-1"});
    let row = t.local(req.clone()).unwrap();
    assert_eq!(row["request"]["from"], "mac");
    assert_eq!(t.local(req).unwrap(), row);
    let answer = json!({"v":2,"caps":CAPS,"op":"answer_sync","requestId":"mac-1","accept":true,"board":t.b,"grant":t.grant});
    assert!(t.local(answer.clone()).is_err());
    for k in ["board", "grant", "requestId"] {
        let mut bad = answer.clone();
        bad[k] = json!("other");
        assert!(exchange(&t.root, "phone", &bad).is_err());
    }
    assert!(exchange(&t.root, "another", &answer).is_err());
    t.blocked();
    let ok = t.call(answer.clone()).unwrap();
    assert_eq!(ok["request"]["state"], "approved");
    assert_eq!(t.call(answer).unwrap(), ok);
    assert!(t
        .call(json!({"op":"pull","after":0,"requestId":"wrong"}))
        .is_err());
    let push = json!({"op":"push","seq":1,"changes":[{"kind":"node","id":"a","base":base,"set":{"title":"确认改动"}}]});
    let receipt = t.call(push.clone()).unwrap();
    assert_eq!(t.call(push).unwrap(), receipt);
    let page = t.call(json!({"op":"pull","after":0})).unwrap();
    let ack = json!({"op":"ack","cursor":page["cursor"]});
    assert_eq!(t.call(ack.clone()).unwrap(), t.call(ack).unwrap());
    t.blocked();
    let finish = json!({"op":"finish_sync","requestId":"mac-1"});
    let end = t.call(finish.clone()).unwrap();
    assert_eq!(end["request"]["state"], "done");
    t.blocked();
    t.call(json!({"op":"request_sync","requestId":"phone-2"}))
        .unwrap();
    assert_eq!(t.call(finish).unwrap(), end);
    assert_eq!(t.questions()[0]["request"]["id"], "phone-2");
    t.blocked();
    assert_eq!(t.board().nodes[0].title, "确认改动");
    assert_eq!(t.board().viewport.zoom, 0.4);
    assert_eq!(t.board().nodes.len(), 1);
}

#[test]
fn crossed_requests_expiry_regrant_and_pause_cannot_authorize() {
    let t = Library::new();
    t.start();
    t.negotiate();
    t.local(json!({"op":"request_sync","requestId":"mac"}))
        .unwrap();
    t.call(json!({"op":"request_sync","requestId":"phone"}))
        .unwrap();
    let old = t
        .call(json!({"op":"answer_sync","requestId":"mac","accept":true}))
        .unwrap();
    assert_eq!(old["request"]["state"], "expired");
    assert_eq!(t.questions()[0]["request"]["id"], "phone");
    t.blocked();
    let mut persisted: Value =
        serde_json::from_slice(&fs::read(t.root.join(STATE)).unwrap()).unwrap();
    persisted["devices"]["phone"]["boards"][&t.b]["transfers"]["history"][1]["expires"] =
        json!(now() - 1);
    fs::write(t.root.join(STATE), encode(&persisted).unwrap()).unwrap();
    assert_eq!(t.hello()["syncRequests"][0]["state"], "expired");
    assert_eq!(t.questions(), json!([]));
    assert!(t
        .local(json!({"op":"answer_sync","requestId":"phone","accept":true}))
        .is_err());
    t.call(json!({"op":"request_sync","requestId":"new"}))
        .unwrap();
    t.local(json!({"op":"answer_sync","requestId":"new","accept":true}))
        .unwrap();
    let mut s = State::load(&t.root).unwrap();
    let g = s
        .devices
        .get_mut("phone")
        .unwrap()
        .boards
        .get_mut(&t.b)
        .unwrap();
    g.transfers.invalidate();
    s.commit(&t.root, Files::new()).unwrap();
    t.blocked();
    let g = s
        .devices
        .get_mut("phone")
        .unwrap()
        .boards
        .get_mut(&t.b)
        .unwrap();
    *g = Grant::new().unwrap();
    s.commit(&t.root, Files::new()).unwrap();
    assert!(t
        .call(json!({"op":"finish_sync","requestId":"new"}))
        .is_err());
    assert_eq!(t.hello()["syncRequests"], json!([]));
}

#[test]
fn first_binding_protects_nonempty_mac_and_replays_empty_import_once() {
    for empty in [false, true] {
        let t = Library::new();
        if empty {
            let mut b = t.board();
            b.nodes.clear();
            st::save_board(&t.root, &b).unwrap();
        }
        t.negotiate();
        t.call(json!({"op":"accept"})).unwrap();
        t.call(json!({"op":"pull","after":0})).unwrap();
        assert!(t
            .local(json!({"op":"request_sync","requestId":"early"}))
            .is_err());
        let upload = json!({"op":"push","seq":1,"changes":[{"kind":"node","id":"mobile","base":0,
                    "set":{"title":"仅一份","x":25,"y":48}}]});
        if !empty {
            assert!(t.call(upload).is_err());
            assert_eq!(t.board().nodes[0].title, "原文");
            continue;
        }
        let receipt = t.call(upload.clone()).unwrap();
        assert_eq!(t.call(upload.clone()).unwrap(), receipt);
        let head = t.call(json!({"op":"pull","after":0})).unwrap()["cursor"].clone();
        t.call(json!({"op":"ack","cursor":head})).unwrap();
        assert!(t.call(upload).is_err());
        t.blocked();
        t.local(json!({"op":"resume_link","allow":true})).unwrap();
        assert_eq!(
            t.call(json!({"op":"pull","after":0})).unwrap()["cursor"],
            head
        );
        t.call(json!({"op":"ack","cursor":head})).unwrap();
        t.blocked();
        assert_eq!(t.board().nodes.len(), 1);
        assert_eq!(t.board().nodes[0].title, "仅一份");
    }
}

#[test]
fn picker_rechecks_direction_revision_and_preserves_prior_grants() {
    let t = Library::new();
    t.negotiate();
    t.start();
    let b = st::create_board(&t.root, &t.p, "原白板").unwrap().id;
    let c = Catalog::read(&t.root).unwrap();
    let mut s = State::load(&t.root).unwrap();
    let pick = |s: &State| center::choices(&t.root, s, &c, "phone").unwrap()["boards"].clone();
    let rows = pick(&s);
    assert_eq!(rows.as_array().unwrap().len(), 1);
    assert_eq!(rows[0]["id"], b);
    assert_eq!(rows[0]["empty"], true);
    let mut q = json!({"device":"phone","board":b,"toMac":false,"revision":rows[0]["revision"]});
    assert!(center::bind(&t.root, &mut s, &c, &q).is_err());
    let mut changed = st::load_board(&t.root, &t.p, &b).unwrap();
    changed.nodes = t.board().nodes;
    st::save_board(&t.root, &changed).unwrap();
    assert!(center::bind(&t.root, &mut s, &c, &q).is_err());
    q["revision"] = pick(&s)[0]["revision"].clone();
    q["toMac"] = json!(true);
    assert!(center::bind(&t.root, &mut s, &c, &q).is_err());
    q["toMac"] = json!(false);
    center::bind(&t.root, &mut s, &c, &q).unwrap();
    let mut reopened = State::load(&t.root).unwrap();
    assert!(center::bind(&t.root, &mut reopened, &c, &q).is_err());
    assert_eq!(pick(&reopened), json!([]));
    let old = &reopened.devices["phone"].boards[&t.b];
    assert!(old.bound());
    assert_eq!(old.token, t.grant);
    assert!(!reopened.devices["phone"].boards[&b].bound());
    assert_eq!(st::load_board(&t.root, &t.p, &b).unwrap().nodes.len(), 1);
}
