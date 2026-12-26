//! 區域網路協作（不經任何雲端）：一台「主持」、其他人用位址＋配對碼加入。
//!
//! 合併方式：以「段落」為單位的三方合併。編輯器會把別人正在改的段落鎖成唯讀，
//! 所以兩個人幾乎不會同時改同一段；真的撞到時，先送達的版本留在原位，
//! 後送達的版本接在後面並加一行警示。
//!
//! 傳輸：一行一個 JSON 的 TCP（內容未加密，只適合可信任的區域網路）。

use crate::jsonv::{n, obj, s, Json};
use std::collections::{BTreeMap, VecDeque};
use std::io::{BufRead, BufReader, Write};
use std::net::{Shutdown, TcpListener, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/* ------------------------------ 段落與三方合併 ------------------------------ */

/// 以空行切成段落；圍欄代碼塊（```／~~~）內的空行不算分隔。
pub fn split_blocks(md: &str) -> Vec<String> {
    let mut blocks: Vec<String> = Vec::new();
    let mut cur: Vec<&str> = Vec::new();
    let mut fence: Option<(char, usize)> = None;
    for line in md.lines() {
        let t = line.trim_start();
        let run = |c: char| t.chars().take_while(|x| *x == c).count();
        match fence {
            Some((c, len)) => {
                if run(c) >= len && t.trim_start_matches(c).trim().is_empty() {
                    fence = None;
                }
            }
            None => {
                for c in ['`', '~'] {
                    if run(c) >= 3 {
                        fence = Some((c, run(c)));
                        break;
                    }
                }
            }
        }
        if fence.is_none() && line.trim().is_empty() && !t.starts_with("```") && !t.starts_with("~~~") {
            if !cur.is_empty() {
                blocks.push(cur.join("\n"));
                cur.clear();
            }
        } else {
            cur.push(line);
        }
    }
    if !cur.is_empty() {
        blocks.push(cur.join("\n"));
    }
    blocks
}

pub fn join_blocks(blocks: &[String], trailing_newline: bool) -> String {
    let mut out = blocks.join("\n\n");
    if trailing_newline && !out.is_empty() {
        out.push('\n');
    }
    out
}

/// LCS 對齊：回傳 a 的每個索引對應到 b 的哪個索引。
/// 先剝掉相同的頭尾（一般編輯只動一小塊），只對中間做 O(n·m) 的 DP；
/// 中間還是太大（超過 400 萬格）就放棄對齊，交給呼叫端當成整塊變動。
fn lcs_map(a: &[String], b: &[String]) -> Vec<Option<usize>> {
    let mut map = vec![None; a.len()];
    let mut head = 0;
    while head < a.len() && head < b.len() && a[head] == b[head] {
        map[head] = Some(head);
        head += 1;
    }
    let (mut ta, mut tb) = (a.len(), b.len());
    while ta > head && tb > head && a[ta - 1] == b[tb - 1] {
        ta -= 1;
        tb -= 1;
        map[ta] = Some(tb);
    }
    let (a, b) = (&a[head..ta], &b[head..tb]);
    let (la, lb) = (a.len(), b.len());
    if la == 0 || lb == 0 || la.saturating_mul(lb) > 4_000_000 {
        return map;
    }
    let mut dp = vec![vec![0u32; lb + 1]; la + 1];
    for i in (0..la).rev() {
        for j in (0..lb).rev() {
            dp[i][j] = if a[i] == b[j] { dp[i + 1][j + 1] + 1 } else { dp[i + 1][j].max(dp[i][j + 1]) };
        }
    }
    let (mut i, mut j) = (0, 0);
    while i < la && j < lb {
        if a[i] == b[j] {
            map[head + i] = Some(head + j);
            i += 1;
            j += 1;
        } else if dp[i + 1][j] >= dp[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    map
}

pub const CONFLICT_NOTE: &str = "⚠ 同步衝突：以下是另一位同時修改的版本，請手動合併後刪除";

/// 以段落為單位的三方合併。`theirs` 是已經在主持端的版本（優先），`mine` 是較晚送達者的版本。
/// 回傳（合併結果, 衝突數）。
pub fn merge3(base: &str, mine: &str, theirs: &str) -> (String, usize) {
    let b = split_blocks(base);
    let m = split_blocks(mine);
    let t = split_blocks(theirs);
    let bm = lcs_map(&b, &m);
    let bt = lcs_map(&b, &t);
    let mut out: Vec<String> = Vec::new();
    let mut conflicts = 0;
    let (mut pb, mut pm, mut pt) = (0usize, 0usize, 0usize);
    // 三邊都對得上的基準段落當錨點；最後再加一個結尾錨點
    let mut anchors: Vec<(usize, usize, usize)> = Vec::new();
    for i in 0..b.len() {
        if let (Some(mi), Some(ti)) = (bm[i], bt[i]) {
            if mi >= pm && ti >= pt {
                anchors.push((i, mi, ti));
                // 單調性由 LCS 保證，這裡只是避免極端情況回頭
                pm = mi;
                pt = ti;
            }
        }
    }
    anchors.push((b.len(), m.len(), t.len()));
    pm = 0;
    pt = 0;
    for (ai, ami, ati) in anchors {
        if ai < pb || ami < pm || ati < pt {
            continue;
        }
        let bc = &b[pb..ai];
        let mc = &m[pm..ami];
        let tc = &t[pt..ati];
        if mc == bc {
            out.extend(tc.iter().cloned());
        } else if tc == bc || mc == tc {
            out.extend(mc.iter().cloned());
        } else if mc.len() == bc.len() && tc.len() == bc.len() {
            // 只有改字、沒有增刪段落：逐段合併（相鄰的兩段分別被兩個人改，不算衝突）
            for k in 0..bc.len() {
                if mc[k] == bc[k] || mc[k] == tc[k] {
                    out.push(tc[k].clone());
                } else if tc[k] == bc[k] {
                    out.push(mc[k].clone());
                } else {
                    conflicts += 1;
                    out.push(tc[k].clone());
                    out.push(CONFLICT_NOTE.to_string());
                    out.push(mc[k].clone());
                }
            }
        } else {
            conflicts += 1;
            out.extend(tc.iter().cloned());
            out.push(CONFLICT_NOTE.to_string());
            out.extend(mc.iter().cloned());
        }
        if ai < b.len() {
            out.push(b[ai].clone());
        }
        pb = ai + 1;
        pm = ami + 1;
        pt = ati + 1;
    }
    (join_blocks(&out, theirs.ends_with('\n') || mine.ends_with('\n')), conflicts)
}

/* ------------------------------ 主持端狀態（純邏輯） ------------------------------ */

#[derive(Debug, Clone, PartialEq)]
pub struct PeerInfo {
    pub id: u32,
    pub name: String,
    /// 這個人正在編輯的段落（純文字，空白已壓縮）；沒有則為空字串
    pub block: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PushOutcome {
    pub version: u64,
    pub text: String,
    pub conflicts: usize,
    /// 文件內容是否因這次推送而改變
    pub changed: bool,
}

const HISTORY: usize = 200;

pub struct Host {
    pub text: String,
    pub version: u64,
    history: VecDeque<(u64, String)>,
    pub peers: BTreeMap<u32, PeerInfo>,
    next_id: u32,
}

pub fn norm_block(t: &str) -> String {
    t.split_whitespace().collect::<Vec<_>>().join(" ")
}

impl Host {
    pub fn new(initial: &str) -> Host {
        let mut history = VecDeque::new();
        history.push_back((0, initial.to_string()));
        Host { text: initial.to_string(), version: 0, history, peers: BTreeMap::new(), next_id: 1 }
    }

    pub fn join(&mut self, name: &str) -> u32 {
        let id = self.next_id;
        self.next_id += 1;
        let name: String = name.trim().chars().take(24).collect();
        let name = if name.is_empty() { format!("訪客{id}") } else { name };
        self.peers.insert(id, PeerInfo { id, name, block: String::new() });
        id
    }

    pub fn leave(&mut self, id: u32) {
        self.peers.remove(&id);
    }

    pub fn set_block(&mut self, id: u32, block: &str) {
        if let Some(p) = self.peers.get_mut(&id) {
            p.block = norm_block(block);
        }
    }

    pub fn roster(&self) -> Vec<PeerInfo> {
        self.peers.values().cloned().collect()
    }

    fn base_text(&self, v: u64) -> Option<&String> {
        self.history.iter().find(|(ver, _)| *ver == v).map(|(_, t)| t)
    }

    /// 某人以 `base` 版本為基礎，送來他現在的全文
    pub fn push(&mut self, base: u64, md: &str) -> PushOutcome {
        let (new, conflicts) = if md == self.text {
            (self.text.clone(), 0)
        } else if base == self.version {
            (md.to_string(), 0)
        } else if let Some(b) = self.base_text(base) {
            merge3(b, md, &self.text)
        } else {
            // 基準版本已經太舊：保留主持端的版本，並把對方的版本接在後面
            (format!("{}\n\n{}\n\n{}", self.text.trim_end(), CONFLICT_NOTE, md.trim()), 1)
        };
        let changed = new != self.text;
        if changed {
            self.version += 1;
            self.text = new;
            self.history.push_back((self.version, self.text.clone()));
            while self.history.len() > HISTORY {
                self.history.pop_front();
            }
        }
        PushOutcome { version: self.version, text: self.text.clone(), conflicts, changed }
    }
}

/* ------------------------------ 事件與訊息 ------------------------------ */

#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    /// 文件有新版本（也用在剛加入時的第一份文件）
    Doc { version: u64, md: String, by: String, conflicts: usize },
    Peers(Vec<PeerInfo>),
    /// 我在名單裡的編號（主持人是 0）
    Me(u32),
    /// 連線結束（原因）
    Closed(String),
}

pub type Callback = Arc<dyn Fn(Event) + Send + Sync>;

fn peers_json(peers: &[PeerInfo]) -> Json {
    Json::Arr(peers.iter().map(|p| obj([("id", n(p.id as f64)), ("name", s(&p.name)), ("block", s(&p.block))])).collect())
}
fn peers_from(j: &Json) -> Vec<PeerInfo> {
    j.as_arr()
        .iter()
        .map(|p| PeerInfo {
            id: p.get("id").and_then(Json::as_f64).unwrap_or(0.0) as u32,
            name: p.get("name").and_then(Json::as_str).unwrap_or("").to_string(),
            block: p.get("block").and_then(Json::as_str).unwrap_or("").to_string(),
        })
        .collect()
}

const MAX_LINE: usize = 16 * 1024 * 1024;
const MAX_PEERS: usize = 16;

fn read_line(r: &mut BufReader<TcpStream>) -> Option<String> {
    let mut buf = String::new();
    let mut total = 0usize;
    loop {
        let before = buf.len();
        match r.read_line(&mut buf) {
            Ok(0) => return None,
            Ok(k) => {
                total += k;
                if total > MAX_LINE {
                    return None;
                }
                if buf.ends_with('\n') {
                    return Some(buf.trim_end().to_string());
                }
                if buf.len() == before {
                    return None;
                }
            }
            Err(_) => return None,
        }
    }
}

fn send(stream: &mut TcpStream, j: &Json) -> bool {
    let mut line = j.stringify();
    line.push('\n');
    stream.write_all(line.as_bytes()).is_ok() && stream.flush().is_ok()
}

fn random_code() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
    format!("{:06}", h.finish() % 1_000_000)
}

/* ------------------------------ 連線工作階段 ------------------------------ */

struct Shared {
    host: Host,
    clients: BTreeMap<u32, TcpStream>,
    my_name: String,
    local_version: u64,
}

enum Role {
    Host { shared: Arc<Mutex<Shared>> },
    Client { stream: Mutex<TcpStream>, version: Arc<Mutex<u64>>, name: String },
}

pub struct Session {
    role: Role,
    stop: Arc<AtomicBool>,
    cb: Callback,
    pub port: u16,
    pub code: String,
}

fn broadcast(shared: &mut Shared, j: &Json) {
    let dead: Vec<u32> = shared.clients.iter_mut().filter_map(|(id, st)| (!send(st, j)).then_some(*id)).collect();
    for id in dead {
        shared.clients.remove(&id);
        shared.host.leave(id);
    }
}

/// 主持端自己也是一位參與者（id 0）：名單裡加上自己
fn roster_with_me(shared: &Shared) -> Vec<PeerInfo> {
    let mut v = vec![PeerInfo { id: 0, name: shared.my_name.clone(), block: shared.host.peers.get(&0).map(|p| p.block.clone()).unwrap_or_default() }];
    v.extend(shared.host.peers.values().filter(|p| p.id != 0).cloned());
    v
}

fn announce_peers(shared: &mut Shared, cb: &Callback) {
    let roster = roster_with_me(shared);
    broadcast(shared, &obj([("t", s("peers")), ("peers", peers_json(&roster))]));
    cb(Event::Peers(roster));
}

fn announce_doc(shared: &mut Shared, cb: &Callback, by: &str, out: &PushOutcome, skip_local: bool) {
    let msg = obj([("t", s("doc")), ("version", n(out.version as f64)), ("md", s(&out.text)), ("by", s(by)), ("conflicts", n(out.conflicts as f64))]);
    broadcast(shared, &msg);
    if !skip_local {
        shared.local_version = out.version;
        cb(Event::Doc { version: out.version, md: out.text.clone(), by: by.to_string(), conflicts: out.conflicts });
    }
}

impl Session {
    /// 開始主持。`port` 為 0 時由系統挑一個空的埠。
    pub fn host(name: &str, port: u16, initial_md: &str, cb: Callback) -> Result<Session, String> {
        let listener = TcpListener::bind(("0.0.0.0", port)).map_err(|e| format!("無法開啟連接埠：{e}"))?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let code = random_code();
        let my_name: String = name.trim().chars().take(24).collect();
        let my_name = if my_name.is_empty() { "主持人".to_string() } else { my_name };
        let mut host = Host::new(initial_md);
        host.peers.insert(0, PeerInfo { id: 0, name: my_name.clone(), block: String::new() });
        let shared = Arc::new(Mutex::new(Shared { host, clients: BTreeMap::new(), my_name, local_version: 0 }));
        let stop = Arc::new(AtomicBool::new(false));
        {
            let (shared, stop, cb, code) = (shared.clone(), stop.clone(), cb.clone(), code.clone());
            std::thread::spawn(move || {
                while !stop.load(Ordering::Relaxed) {
                    match listener.accept() {
                        Ok((stream, _)) => {
                            let (shared, stop, cb, code) = (shared.clone(), stop.clone(), cb.clone(), code.clone());
                            std::thread::spawn(move || serve_client(stream, shared, stop, cb, code));
                        }
                        Err(_) => std::thread::sleep(Duration::from_millis(80)),
                    }
                }
            });
        }
        {
            let mut g = shared.lock().unwrap();
            cb(Event::Me(0));
            announce_peers(&mut g, &cb);
        }
        Ok(Session { role: Role::Host { shared }, stop, cb, port, code })
    }

    /// 加入別人主持的文件。`addr` 形如 `192.168.1.5:7878`。
    pub fn join(name: &str, addr: &str, code: &str, cb: Callback) -> Result<Session, String> {
        let addr = normalize_addr(addr);
        let sock = addr.to_socket_addrs().map_err(|_| "位址格式不對（例：192.168.1.5:7878）".to_string())?.next().ok_or("找不到這個位址")?;
        let mut stream = TcpStream::connect_timeout(&sock, Duration::from_secs(6)).map_err(|e| {
            format!("連不上主持人（{e}）。請確認：兩台在同一個 Wi-Fi／網段、位址與連接埠正確，並在主持人那台的 Windows 防火牆彈窗選「允許」（或手動允許 Flowriter 的私人網路連入）")
        })?;
        let _ = stream.set_nodelay(true);
        let hello = obj([("t", s("hello")), ("name", s(name)), ("code", s(code.trim()))]);
        if !send(&mut stream, &hello) {
            return Err("連線中斷".into());
        }
        let mut reader = BufReader::new(stream.try_clone().map_err(|e| e.to_string())?);
        let _ = reader.get_ref().set_read_timeout(Some(Duration::from_secs(8)));
        let first = read_line(&mut reader).ok_or("主持人沒有回應")?;
        let j = Json::parse(&first).ok_or("回應格式不對")?;
        match j.get("t").and_then(Json::as_str) {
            Some("deny") => return Err(j.get("why").and_then(Json::as_str).unwrap_or("被拒絕").to_string()),
            Some("doc") => {}
            _ => return Err("回應格式不對".into()),
        }
        let _ = reader.get_ref().set_read_timeout(None);
        let version = Arc::new(Mutex::new(0u64));
        let stop = Arc::new(AtomicBool::new(false));
        handle_client_msg(&j, &version, &cb);
        {
            let (version, cb, stop) = (version.clone(), cb.clone(), stop.clone());
            std::thread::spawn(move || {
                while let Some(line) = read_line(&mut reader) {
                    if let Some(j) = Json::parse(&line) {
                        handle_client_msg(&j, &version, &cb);
                    }
                }
                if !stop.load(Ordering::Relaxed) {
                    cb(Event::Closed("主持人已結束或連線中斷".into()));
                }
            });
        }
        let port = sock.port();
        Ok(Session { role: Role::Client { stream: Mutex::new(stream), version, name: name.to_string() }, stop, cb, port, code: code.to_string() })
    }

    /// 送出我現在的全文，以及我正在編輯的段落文字
    pub fn push(&self, md: &str, block: &str) {
        match &self.role {
            Role::Host { shared } => {
                let mut g = shared.lock().unwrap();
                g.host.set_block(0, block);
                let base = g.local_version;
                let out = g.host.push(base, md);
                let me = g.my_name.clone();
                if out.changed {
                    // 主持人自己的畫面只有在合併改變了內容（md 與結果不同）時才需要重新套用
                    announce_doc(&mut g, &self.cb, &me, &out, out.text == md);
                    g.local_version = out.version;
                }
                if !out.changed && out.version != g.local_version {
                    g.local_version = out.version;
                }
                announce_peers(&mut g, &self.cb);
            }
            Role::Client { stream, version, .. } => {
                let base = *version.lock().unwrap();
                let msg = obj([("t", s("push")), ("base", n(base as f64)), ("md", s(md)), ("block", s(block))]);
                let _ = send(&mut stream.lock().unwrap(), &msg);
            }
        }
    }

    /// 只更新「我正在編輯哪一段」
    pub fn presence(&self, block: &str) {
        match &self.role {
            Role::Host { shared } => {
                let mut g = shared.lock().unwrap();
                g.host.set_block(0, block);
                announce_peers(&mut g, &self.cb);
            }
            Role::Client { stream, .. } => {
                let _ = send(&mut stream.lock().unwrap(), &obj([("t", s("presence")), ("block", s(block))]));
            }
        }
    }

    pub fn is_host(&self) -> bool {
        matches!(self.role, Role::Host { .. })
    }

    pub fn stop(&self) {
        if self.stop.swap(true, Ordering::Relaxed) {
            return;
        }
        match &self.role {
            Role::Host { shared } => {
                let mut g = shared.lock().unwrap();
                broadcast(&mut g, &obj([("t", s("bye"))]));
                for (_, st) in g.clients.iter() {
                    let _ = st.shutdown(Shutdown::Both);
                }
                g.clients.clear();
            }
            Role::Client { stream, name, .. } => {
                let _ = name;
                let _ = stream.lock().unwrap().shutdown(Shutdown::Both);
            }
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.stop();
    }
}

fn handle_client_msg(j: &Json, version: &Arc<Mutex<u64>>, cb: &Callback) {
    match j.get("t").and_then(Json::as_str) {
        Some("doc") => {
            if let Some(id) = j.get("id").and_then(Json::as_f64) {
                cb(Event::Me(id as u32));
            }
            let v = j.get("version").and_then(Json::as_f64).unwrap_or(0.0) as u64;
            *version.lock().unwrap() = v;
            cb(Event::Doc {
                version: v,
                md: j.get("md").and_then(Json::as_str).unwrap_or("").to_string(),
                by: j.get("by").and_then(Json::as_str).unwrap_or("").to_string(),
                conflicts: j.get("conflicts").and_then(Json::as_f64).unwrap_or(0.0) as usize,
            });
        }
        Some("peers") => cb(Event::Peers(peers_from(j.get("peers").unwrap_or(&Json::Null)))),
        Some("bye") => cb(Event::Closed("主持人已結束協作".into())),
        _ => {}
    }
}

fn serve_client(stream: TcpStream, shared: Arc<Mutex<Shared>>, stop: Arc<AtomicBool>, cb: Callback, code: String) {
    let _ = stream.set_nodelay(true);
    let Ok(mut writer) = stream.try_clone() else { return };
    let mut reader = BufReader::new(stream);
    let _ = reader.get_ref().set_read_timeout(Some(Duration::from_secs(8)));
    let Some(first) = read_line(&mut reader) else { return };
    let Some(hello) = Json::parse(&first) else { return };
    if hello.get("t").and_then(Json::as_str) != Some("hello") {
        return;
    }
    if hello.get("code").and_then(Json::as_str).unwrap_or("") != code {
        let _ = send(&mut writer, &obj([("t", s("deny")), ("why", s("配對碼不對"))]));
        return;
    }
    let _ = reader.get_ref().set_read_timeout(None);
    let id = {
        let mut g = shared.lock().unwrap();
        if g.clients.len() >= MAX_PEERS {
            let _ = send(&mut writer, &obj([("t", s("deny")), ("why", s("人數已滿"))]));
            return;
        }
        let id = g.host.join(hello.get("name").and_then(Json::as_str).unwrap_or(""));
        let welcome = obj([("t", s("doc")), ("version", n(g.host.version as f64)), ("md", s(&g.host.text)), ("by", s("")), ("conflicts", n(0.0)), ("id", n(id as f64))]);
        if !send(&mut writer, &welcome) {
            g.host.leave(id);
            return;
        }
        if let Ok(w) = writer.try_clone() {
            g.clients.insert(id, w);
        }
        announce_peers(&mut g, &cb);
        id
    };
    while !stop.load(Ordering::Relaxed) {
        let Some(line) = read_line(&mut reader) else { break };
        let Some(j) = Json::parse(&line) else { continue };
        let mut g = shared.lock().unwrap();
        match j.get("t").and_then(Json::as_str) {
            Some("push") => {
                let base = j.get("base").and_then(Json::as_f64).unwrap_or(0.0) as u64;
                let md = j.get("md").and_then(Json::as_str).unwrap_or("").to_string();
                g.host.set_block(id, j.get("block").and_then(Json::as_str).unwrap_or(""));
                let out = g.host.push(base, &md);
                let by = g.host.peers.get(&id).map(|p| p.name.clone()).unwrap_or_default();
                if out.changed {
                    announce_doc(&mut g, &cb, &by, &out, false);
                } else if out.text != md {
                    // 沒變，但寄件者的畫面與結果不同：單獨補一份給他
                    let msg = obj([("t", s("doc")), ("version", n(out.version as f64)), ("md", s(&out.text)), ("by", s("")), ("conflicts", n(0.0))]);
                    if let Some(st) = g.clients.get_mut(&id) {
                        let _ = send(st, &msg);
                    }
                }
                announce_peers(&mut g, &cb);
            }
            Some("presence") => {
                g.host.set_block(id, j.get("block").and_then(Json::as_str).unwrap_or(""));
                announce_peers(&mut g, &cb);
            }
            _ => {}
        }
    }
    let mut g = shared.lock().unwrap();
    g.clients.remove(&id);
    g.host.leave(id);
    announce_peers(&mut g, &cb);
}

/// 整理使用者輸入的位址：去掉空白與 http://、全形冒號轉半形、沒寫連接埠就補預設 7878
pub fn normalize_addr(raw: &str) -> String {
    let mut a: String = raw.trim().replace('：', ":").replace('。', ".").replace('\u{3000}', "");
    a.retain(|c| !c.is_whitespace());
    for p in ["http://", "https://", "tcp://"] {
        if let Some(r) = a.strip_prefix(p) {
            a = r.to_string();
        }
    }
    let a = a.trim_end_matches('/').to_string();
    if a.contains(':') { a } else { format!("{a}:{DEFAULT_PORT}") }
}

/// 預設連接埠：固定好記，也方便在防火牆放行
pub const DEFAULT_PORT: u16 = 7878;

/// 區域網路上別人連得到的本機位址（拿來顯示給對方輸入）；找不到時回傳空
pub fn local_ip() -> String {
    // 不會真的送封包：UDP connect 只是讓系統挑出對外網卡
    std::net::UdpSocket::bind("0.0.0.0:0")
        .and_then(|sock| {
            sock.connect("192.0.2.1:9")?;
            sock.local_addr()
        })
        .map(|a| a.ip().to_string())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn normalizes_addr() {
        assert_eq!(normalize_addr(" 192.168.1.5 "), "192.168.1.5:7878");
        assert_eq!(normalize_addr("192.168.1.5：9000"), "192.168.1.5:9000");
        assert_eq!(normalize_addr("http://10.0.0.2:7878/"), "10.0.0.2:7878");
    }

    #[test]
    fn splits_blocks_and_respects_fences() {
        let md = "# 標題\n\n段落一\n第二行\n\n```js\na\n\nb\n```\n\n- x\n- y\n";
        let b = split_blocks(md);
        assert_eq!(b, vec!["# 標題", "段落一\n第二行", "```js\na\n\nb\n```", "- x\n- y"]);
        assert_eq!(join_blocks(&b, true), md);
    }

    #[test]
    fn merges_disjoint_edits() {
        let base = "A\n\nB\n\nC\n";
        let mine = "A\n\nB 改\n\nC\n";
        let theirs = "A\n\nB\n\nC 也改\n";
        let (m, c) = merge3(base, mine, theirs);
        assert_eq!(c, 0);
        assert_eq!(m, "A\n\nB 改\n\nC 也改\n");
    }

    #[test]
    fn merges_inserts_at_different_places() {
        let base = "A\n\nB\n";
        let mine = "新頭\n\nA\n\nB\n";
        let theirs = "A\n\nB\n\n新尾\n";
        let (m, c) = merge3(base, mine, theirs);
        assert_eq!(c, 0);
        assert_eq!(m, "新頭\n\nA\n\nB\n\n新尾\n");
    }

    #[test]
    fn same_edit_is_not_a_conflict_and_delete_merges() {
        assert_eq!(merge3("A\n\nB\n", "A\n\nX\n", "A\n\nX\n"), ("A\n\nX\n".to_string(), 0));
        let (m, c) = merge3("A\n\nB\n\nC\n\nD\n", "A\n\nC\n\nD\n", "A\n\nB\n\nC\n\nD 改\n");
        assert_eq!(c, 0);
        assert_eq!(m, "A\n\nC\n\nD 改\n");
    }

    #[test]
    fn conflicting_edits_keep_theirs_then_note_then_mine() {
        let (m, c) = merge3("A\n\nB\n", "A\n\nB 我的\n", "A\n\nB 他的\n");
        assert_eq!(c, 1);
        assert_eq!(m, format!("A\n\nB 他的\n\n{CONFLICT_NOTE}\n\nB 我的\n"));
    }

    #[test]
    fn host_push_fast_forward_and_merge() {
        let mut h = Host::new("A\n\nB\n");
        let o = h.push(0, "A 改\n\nB\n");
        assert!(o.changed && o.version == 1);
        // 另一個人還停在版本 0，改了 B
        let o2 = h.push(0, "A\n\nB 改\n");
        assert!(o2.changed && o2.version == 2 && o2.conflicts == 0);
        assert_eq!(o2.text, "A 改\n\nB 改\n");
        // 完全相同的推送不產生新版本
        assert!(!h.push(2, "A 改\n\nB 改\n").changed);
    }

    #[test]
    fn presence_is_normalized_and_roster_lists_peers() {
        let mut h = Host::new("");
        let a = h.join("  小明 ");
        h.set_block(a, "  一  段\n 文字 ");
        let r = h.roster();
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].name, "小明");
        assert_eq!(r[0].block, "一 段 文字");
        h.leave(a);
        assert!(h.roster().is_empty());
    }

    fn collector() -> (Callback, mpsc::Receiver<Event>) {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        (Arc::new(move |e| {
            let _ = tx.lock().unwrap().send(e);
        }), rx)
    }
    fn wait_doc(rx: &mpsc::Receiver<Event>, want: &str) -> bool {
        let end = std::time::Instant::now() + Duration::from_secs(5);
        while std::time::Instant::now() < end {
            if let Ok(Event::Doc { md, .. }) = rx.recv_timeout(Duration::from_millis(200)) {
                if md == want {
                    return true;
                }
            }
        }
        false
    }

    #[test]
    fn two_peers_over_tcp_converge() {
        let (hcb, hrx) = collector();
        let host = Session::host("主持", 0, "A\n\nB\n", hcb).unwrap();
        // 錯的配對碼被拒絕
        let (bad, _) = collector();
        assert!(Session::join("壞人", &format!("127.0.0.1:{}", host.port), "000000x", bad).is_err());
        let (ccb, crx) = collector();
        let client = Session::join("小明", &format!("127.0.0.1:{}", host.port), &host.code, ccb).unwrap();
        assert!(wait_doc(&crx, "A\n\nB\n"));
        // 客人改 A → 主持人看到
        client.push("A 客\n\nB\n", "A 客");
        assert!(wait_doc(&hrx, "A 客\n\nB\n"));
        // 主持人改 B → 客人看到，且 A 的修改還在
        host.push("A 客\n\nB 主\n", "B 主");
        assert!(wait_doc(&crx, "A 客\n\nB 主\n"));
        // 名單含兩人，並帶著各自正在編輯的段落
        let end = std::time::Instant::now() + Duration::from_secs(3);
        let mut ok = false;
        while std::time::Instant::now() < end && !ok {
            if let Ok(Event::Peers(p)) = crx.recv_timeout(Duration::from_millis(200)) {
                ok = p.len() == 2 && p.iter().any(|x| x.name == "主持" && x.block == "B 主");
            }
        }
        assert!(ok);
        client.stop();
        host.stop();
    }
}
