//! Android 0.10 sends requestId on the control messages only. The authorization
//! for data packets is therefore exclusive to (device, board, grant).
use super::*;

pub(super) const CAP: &str = "sync_request";
const TTL: i64 = 300;

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Side {
    Mac,
    Phone,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Phase {
    Pending,
    Approved,
    Declined,
    Expired,
    Done,
}

#[derive(Serialize, Deserialize, Clone)]
struct Request {
    id: String,
    from: Side,
    state: Phase,
    expires: i64,
    #[serde(default)]
    later: bool,
    #[serde(default)]
    sealed: bool,
}
impl Request {
    fn phase(&self, time: i64) -> Phase {
        if self.expires <= time && matches!(self.state, Phase::Pending | Phase::Approved) {
            Phase::Expired
        } else {
            self.state
        }
    }
    fn active(&self, time: i64) -> bool {
        matches!(self.phase(time), Phase::Pending | Phase::Approved)
    }
    fn row(&self, board: &str, grant: &str, time: i64) -> Value {
        json!({"board":board, "grant":grant, "id":self.id, "from":self.from,
               "state":self.phase(time), "expires":self.expires})
    }
}

#[derive(Default, Serialize, Deserialize, Clone)]
pub(super) struct Transfers {
    #[serde(default)]
    history: Vec<Request>,
    #[serde(default)]
    last: i64,
    #[serde(default)]
    resume_until: i64,
}

impl Transfers {
    pub(super) fn invalidate(&mut self) {
        if let Some(r) = self.history.last_mut().filter(|r| r.active(now())) {
            r.state = Phase::Expired;
        }
        self.resume_until = 0;
    }

    fn control(&mut self, actor: Side, op: &str, q: &Value, time: i64) -> Res<bool> {
        let key = id(q, "requestId")?;
        if op == "request_sync" {
            if let Some(old) = self.history.iter().find(|r| r.id == key) {
                if old.from != actor {
                    return Err("请求方向不符".into());
                }
                return Ok(false);
            }
            if self.resume_until > time {
                return Err("正在恢复绑定，请稍后重试".into());
            }
            // Preserve terminal receipts through the retry window. Do not evict
            // a still-retryable ID to make room for a second authorization.
            self.history.retain(|r| r.expires + TTL > time);
            if self.history.len() >= 32 {
                return Err("请求过于频繁，请稍后重试".into());
            }
            if let Some(r) = self.history.last_mut().filter(|r| r.active(time)) {
                // Crossed requests: the phone is already in 'send', so let its
                // request win, but still require explicit confirmation on Mac.
                if actor == Side::Phone && r.from == Side::Mac && r.state == Phase::Pending {
                    r.state = Phase::Expired;
                } else {
                    return Err("这块白板已有同步请求，请先处理".into());
                }
            }
            self.history.push(Request {
                id: key.into(),
                from: actor,
                state: Phase::Pending,
                expires: time + TTL,
                later: false,
                sealed: false,
            });
            return Ok(true);
        }

        let r = self
            .history
            .iter_mut()
            .find(|r| r.id == key)
            .ok_or("同步请求已失效")?;
        let phase = r.phase(time);
        match op {
            "later_sync"
                if actor == Side::Mac && r.from == Side::Phone && phase == Phase::Pending =>
            {
                r.later = true;
            }
            "answer_sync" if actor != r.from => {
                let accept = q["accept"].as_bool().ok_or("缺少同步决定")?;
                let decision = if accept {
                    Phase::Approved
                } else {
                    Phase::Declined
                };
                if phase == decision || (actor == Side::Phone && phase == Phase::Expired) {
                    return Ok(false);
                }
                if phase != Phase::Pending {
                    return Err("同步请求已处理或已过期".into());
                }
                r.state = decision;
                if accept {
                    r.expires = time + TTL;
                }
            }
            "finish_sync" if actor == Side::Phone => {
                if matches!(phase, Phase::Done | Phase::Expired) {
                    return Ok(false);
                }
                if phase != Phase::Approved {
                    return Err("同步尚未确认".into());
                }
                r.state = Phase::Done;
                self.last = time;
            }
            _ => return Err("同步请求方向或状态不符".into()),
        }
        Ok(true)
    }
}

impl Grant {
    pub(super) fn bound(&self) -> bool {
        self.accepted && self.ack > 0
    }

    pub(super) fn status(&self, board: &str, time: i64) -> Value {
        let r = self.transfers.history.last();
        json!({"board":board, "grant":self.token,"bound":self.bound(),"last":self.transfers.last,
               "resumeUntil":self.transfers.resume_until,
               "request":r.map(|v|v.row(board,&self.token,time))})
    }

    // First binding ends at the first durable ACK. Restoring a phone-side
    // detached link has no requestId in 0.10, so it needs its own Mac consent.
    pub(super) fn allow_packet(&self, op: &str, q: &Value, time: i64) -> Res<()> {
        if !self.bound() {
            return Ok(());
        }
        let r = self.transfers.history.last();
        let approved = r.is_some_and(|r| r.phase(time) == Phase::Approved && !r.sealed);
        if let Some(key) = q.get("requestId") {
            if !approved || r.is_none_or(|r| key != &r.id) {
                return Err("同步请求不匹配".into());
            }
        }
        // A lost ACK response or an offline phone in 'finish' must not strand
        // already committed data. The normal offered-cursor check still applies.
        if op == "ack" || approved || self.transfers.resume_until > time {
            return Ok(());
        }
        Err("请先确认本次同步。若已在手机解除绑定，请在 Mac 允许恢复原绑定".into())
    }

    // An ACK closes the data window even when all changes conflicted and
    // the cursor stayed put. Only finish_sync marks an approved round done.
    pub(super) fn acknowledge(&mut self, cursor: u64, time: i64) -> bool {
        if cursor == 0 || cursor < self.ack {
            return false;
        }
        let binding = self.ack == 0 || self.transfers.resume_until > time;
        self.ack = cursor;
        if binding {
            self.transfers.last = time;
            self.transfers.resume_until = 0;
        } else if let Some(r) = self
            .transfers
            .history
            .last_mut()
            .filter(|r| r.phase(time) == Phase::Approved)
        {
            r.sealed = true;
        }
        binding
    }
}

pub(super) fn hello(
    root: &Path,
    s: &mut State,
    catalog: &Catalog,
    device: &str,
    q: &Value,
) -> Res<Value> {
    let feature = q["features"]
        .as_array()
        .is_some_and(|a| a.iter().any(|v| v == CAP));
    if feature && !s.device(device)?.requests {
        s.devices.get_mut(device).unwrap().requests = true;
        s.commit(root, Files::new())?;
    }
    let peer = s.device(device)?;
    let mut result = creation::hello(peer, catalog);
    if peer.requests {
        // Never silently fall back to automatic transfer after negotiation.
        result["caps"].as_array_mut().unwrap().push(json!(CAP));
        let time = now();
        let mut rows = Vec::new();
        for (b, g) in &peer.boards {
            if !catalog.0.contains_key(b) {
                continue;
            }
            if let Some(r) = g.transfers.history.last() {
                rows.push(r.row(b, &g.token, time));
            }
        }
        result["syncRequests"] = json!(rows);
    }
    Ok(result)
}

pub(super) fn questions(s: &State, catalog: &Catalog) -> Value {
    let time = now();
    let mut items = Vec::new();
    for (device, d) in &s.devices {
        if d.paused || !d.requests {
            continue;
        }
        for (b, g) in &d.boards {
            let Some((_, folder, meta)) = catalog.0.get(b) else {
                continue;
            };
            if let Some(r) = g
                .transfers
                .history
                .last()
                .filter(|r| r.from == Side::Phone && r.phase(time) == Phase::Pending)
            {
                items.push(
                    json!({"device":device,"name":d.name,"transport":d.channel,"folder":folder,
                    "title":meta.name,"request":r.row(b,&g.token,time),"later":r.later}),
                );
            }
        }
    }
    items.sort_by_key(|item| item["request"]["expires"].as_i64());
    json!(items)
}

pub(super) fn control(
    root: &Path,
    s: &mut State,
    catalog: &Catalog,
    device: &str,
    q: &Value,
    mac: bool,
) -> Res<Value> {
    let op = field(q, "op")?;
    let b = id(q, "board")?;
    if !s.device(device)?.requests {
        return Err("请用随手记 0.10 或更高版本连接".into());
    }
    if !catalog.0.contains_key(b) || !s.grant(device, b, q)?.bound() {
        return Err("请先完成白板绑定".into());
    }
    let d = s.devices.get_mut(device).unwrap();
    let g = d.boards.get_mut(b).unwrap();
    let time = now();
    if mac && op == "resume_link" {
        if g.transfers.history.last().is_some_and(|r| r.active(time)) {
            return Err("请先处理同步请求".into());
        }
        g.transfers.resume_until = if q["allow"].as_bool().ok_or("未选择是否恢复")? {
            time + TTL
        } else {
            0
        };
        s.commit(root, Files::new())?;
        return Ok(Value::Null);
    }
    let actor = if mac { Side::Mac } else { Side::Phone };
    let changed = g.transfers.control(actor, op, q, time)?;
    let r = g
        .transfers
        .history
        .iter()
        .find(|r| q["requestId"] == r.id)
        .ok_or("同步请求已失效")?;
    let result = json!({"request":r.row(b,&g.token,time)});
    if changed {
        if op == "finish_sync" {
            d.last = time;
        }
        s.commit(root, Files::new())?;
        if op != "later_sync" {
            wire::wake()
        }
    }
    Ok(result)
}
