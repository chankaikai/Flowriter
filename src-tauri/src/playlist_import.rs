//! 從網易雲／QQ 音樂／酷狗／酷我讀取「歌單」的曲目清單（只有歌名與歌手，不下載音訊）。
//! 這些都是各平台網頁版用的非公開介面，隨時可能改版；失敗時回傳錯誤代碼，由前端顯示說明。
use serde_json::{json, Value};
use std::time::Duration;

pub struct Imported {
    pub name: String,
    pub tracks: Vec<(String, String)>,
}

static NULL: Value = Value::Null;

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

/// 從貼上的網址或純數字取出歌單 ID。
pub fn extract_id(source: &str, input: &str) -> Option<String> {
    let s = input.trim();
    if s.is_empty() {
        return None;
    }
    if s.chars().all(|c| c.is_ascii_digit()) {
        return Some(s.to_string());
    }
    let keys: &[&str] = match source {
        "netease" => &["id=", "playlist/", "playlist?id="],
        "qq" => &["id=", "playlist/", "taoge?id="],
        "kugou" => &["specialid=", "special/single/", "id="],
        "kuwo" => &["playlist_detail/", "pid=", "playlist/"],
        _ => return None,
    };
    for k in keys {
        if let Some(i) = s.find(k) {
            let digits: String = s[i + k.len()..].chars().take_while(|c| c.is_ascii_digit()).collect();
            if !digits.is_empty() {
                return Some(digits);
            }
        }
    }
    None
}

fn decode_entities(s: &str) -> String {
    s.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&#039;", "'")
}

fn names(v: &Value) -> String {
    v.as_array().map(|a| a.iter().filter_map(|x| x.get("name").and_then(|n| n.as_str())).collect::<Vec<_>>().join("/")).unwrap_or_default()
}

pub fn parse_netease_tracks(v: &Value) -> Vec<(String, String)> {
    let arr = v.get("songs").or_else(|| v.get("playlist").and_then(|p| p.get("tracks")));
    arr.and_then(|a| a.as_array())
        .map(|a| a.iter().filter_map(|t| Some((t.get("name")?.as_str()?.to_string(), names(t.get("ar").or_else(|| t.get("artists")).unwrap_or(&NULL))))).collect())
        .unwrap_or_default()
}

pub fn parse_qq(v: &Value) -> Option<Imported> {
    let d = v.get("req_0")?.get("data")?;
    let name = d.get("dirinfo").and_then(|x| x.get("title")).and_then(|x| x.as_str()).unwrap_or("QQ 音樂歌單").to_string();
    let tracks: Vec<(String, String)> = d
        .get("songlist")?
        .as_array()?
        .iter()
        .filter_map(|t| Some((t.get("name").or_else(|| t.get("songname"))?.as_str()?.to_string(), names(t.get("singer").unwrap_or(&NULL)))))
        .collect();
    Some(Imported { name, tracks })
}

/// 酷狗的 filename 形如「歌手 - 歌名」
pub fn parse_kugou(v: &Value) -> Vec<(String, String)> {
    v.get("data")
        .and_then(|d| d.get("info"))
        .and_then(|a| a.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|t| {
                    let f = t.get("filename")?.as_str()?;
                    Some(match f.split_once(" - ") {
                        Some((artist, title)) => (title.trim().to_string(), artist.trim().to_string()),
                        None => (f.trim().to_string(), String::new()),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_kuwo(v: &Value) -> Option<Imported> {
    let name = v.get("title").and_then(|x| x.as_str()).map(decode_entities).unwrap_or_else(|| "酷我歌單".to_string());
    let tracks = v
        .get("musiclist")?
        .as_array()?
        .iter()
        .filter_map(|t| Some((decode_entities(t.get("name")?.as_str()?), decode_entities(t.get("artist").and_then(|x| x.as_str()).unwrap_or("")))))
        .collect();
    Some(Imported { name, tracks })
}

async fn get_json(c: &reqwest::Client, url: &str, referer: &str) -> Result<Value, String> {
    let r = c.get(url).header("Referer", referer).send().await.map_err(|_| "net".to_string())?;
    if !r.status().is_success() {
        return Err("net".into());
    }
    let t = r.text().await.map_err(|_| "net".to_string())?;
    serde_json::from_str(&t).map_err(|_| "parse".into())
}

/// 錯誤代碼：bad_source／bad_id／net／parse／empty
pub async fn fetch(source: &str, input: &str) -> Result<Imported, String> {
    let id = extract_id(source, input).ok_or("bad_id")?;
    let c = reqwest::Client::builder().user_agent(UA).timeout(Duration::from_secs(20)).build().map_err(|_| "net".to_string())?;
    let out = match source {
        "netease" => {
            let v = get_json(&c, &format!("https://music.163.com/api/v6/playlist/detail?id={id}&n=100000&s=0"), "https://music.163.com/").await?;
            let pl = v.get("playlist").ok_or("parse")?;
            let name = pl.get("name").and_then(|x| x.as_str()).unwrap_or("網易雲歌單").to_string();
            let ids: Vec<i64> = pl.get("trackIds").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|t| t.get("id")?.as_i64()).collect()).unwrap_or_default();
            let mut tracks = parse_netease_tracks(&v);
            // 歌單很大時 tracks 會被截短，剩下的用 trackIds 分批補齊
            if ids.len() > tracks.len() {
                tracks.clear();
                for chunk in ids.chunks(200) {
                    let q = json!(chunk.iter().map(|i| json!({ "id": i })).collect::<Vec<_>>()).to_string();
                    let enc: String = q.bytes().map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
                    let d = get_json(&c, &format!("https://music.163.com/api/v3/song/detail?c={enc}"), "https://music.163.com/").await?;
                    tracks.extend(parse_netease_tracks(&d));
                }
            }
            Imported { name, tracks }
        }
        "qq" => {
            let body = json!({"comm": {"ct": 24, "cv": 0}, "req_0": {"module": "music.srfDissInfo.aiDissInfo", "method": "uniform_get_Dissinfo",
                "param": {"disstid": id.parse::<u64>().map_err(|_| "bad_id".to_string())?, "userinfo": 1, "tag": 1, "orderlist": 1, "song_begin": 0, "song_num": 1000}}});
            let r = c.post("https://u.y.qq.com/cgi-bin/musicu.fcg").header("Referer", "https://y.qq.com/").header("Content-Type", "application/json").body(body.to_string()).send().await.map_err(|_| "net".to_string())?;
            let v: Value = serde_json::from_str(&r.text().await.map_err(|_| "net".to_string())?).map_err(|_| "parse".to_string())?;
            parse_qq(&v).ok_or("parse")?
        }
        "kugou" => {
            let v = get_json(&c, &format!("https://mobiles.kugou.com/api/v3/special/song?specialid={id}&page=1&pagesize=1000&plat=0&version=8000"), "https://www.kugou.com/").await?;
            let tracks = parse_kugou(&v);
            let name = match get_json(&c, &format!("https://mobiles.kugou.com/api/v3/special/info?specialid={id}"), "https://www.kugou.com/").await {
                Ok(i) => i.get("data").and_then(|d| d.get("specialname")).and_then(|x| x.as_str()).unwrap_or("酷狗歌單").to_string(),
                Err(_) => "酷狗歌單".to_string(),
            };
            Imported { name, tracks }
        }
        "kuwo" => {
            let v = get_json(&c, &format!("http://nplserver.kuwo.cn/pl.svc?op=getlistinfo&pid={id}&pn=0&rn=1000&encode=utf8&keyset=pl2012&identity=kuwo&pcmp4=1"), "http://www.kuwo.cn/").await?;
            parse_kuwo(&v).ok_or("parse")?
        }
        _ => return Err("bad_source".into()),
    };
    if out.tracks.is_empty() {
        return Err("empty".into());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_from_urls() {
        assert_eq!(extract_id("netease", "https://music.163.com/#/playlist?id=123456&uct=1").as_deref(), Some("123456"));
        assert_eq!(extract_id("netease", "https://music.163.com/playlist/987/1/?userid=2").as_deref(), Some("987"));
        assert_eq!(extract_id("qq", "https://y.qq.com/n/ryqq/playlist/7654321").as_deref(), Some("7654321"));
        assert_eq!(extract_id("kugou", "https://www.kugou.com/yy/special/single/42.html").as_deref(), Some("42"));
        assert_eq!(extract_id("kuwo", "http://www.kuwo.cn/playlist_detail/3333").as_deref(), Some("3333"));
        assert_eq!(extract_id("kuwo", " 555 ").as_deref(), Some("555"));
        assert_eq!(extract_id("qq", "沒有數字"), None);
    }

    #[test]
    fn parses_shapes() {
        let n = json!({"songs":[{"name":"晴天","ar":[{"name":"周杰倫"}]},{"name":"Song","ar":[{"name":"A"},{"name":"B"}]}]});
        assert_eq!(parse_netease_tracks(&n), vec![("晴天".into(), "周杰倫".into()), ("Song".into(), "A/B".into())]);
        let q = json!({"req_0":{"data":{"dirinfo":{"title":"我的歌單"},"songlist":[{"name":"七里香","singer":[{"name":"周杰倫"}]}]}}});
        let i = parse_qq(&q).unwrap();
        assert_eq!((i.name.as_str(), i.tracks.len()), ("我的歌單", 1));
        let k = json!({"data":{"info":[{"filename":"周杰倫 - 稻香"},{"filename":"純歌名"}]}});
        assert_eq!(parse_kugou(&k), vec![("稻香".into(), "周杰倫".into()), ("純歌名".into(), "".into())]);
        let w = json!({"title":"A&amp;B","musiclist":[{"name":"X&nbsp;Y","artist":"Z"}]});
        let i = parse_kuwo(&w).unwrap();
        assert_eq!((i.name.as_str(), i.tracks[0].0.as_str()), ("A&B", "X Y"));
    }
}
