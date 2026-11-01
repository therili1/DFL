// The "Servers" tab: reads and edits an instance's servers.dat (uncompressed
// NBT, the format Minecraft itself uses) and pings servers for their status.

use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{Read, Write},
    net::{TcpStream, ToSocketAddrs},
    path::PathBuf,
    time::{Duration, Instant},
};
use tauri::AppHandle;

use crate::instance_path;

// ── minimal NBT ───────────────────────────────────────────────────────────

#[derive(Clone, Debug)]
enum Nbt {
    Byte(i8),
    Short(i16),
    Int(i32),
    Long(i64),
    Float(f32),
    Double(f64),
    ByteArray(Vec<i8>),
    /// Raw (modified UTF-8) bytes, so strings we never touch round-trip exactly.
    Str(Vec<u8>),
    List(u8, Vec<Nbt>),
    Compound(Vec<(String, Nbt)>),
    IntArray(Vec<i32>),
    LongArray(Vec<i64>),
}

struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, count: usize) -> Result<&'a [u8], String> {
        let end = self.pos.checked_add(count).ok_or("Corrupt NBT")?;
        if end > self.data.len() {
            return Err("servers.dat is truncated or corrupt".into());
        }
        let slice = &self.data[self.pos..end];
        self.pos = end;
        Ok(slice)
    }
    fn u8(&mut self) -> Result<u8, String> { Ok(self.take(1)?[0]) }
    fn i16(&mut self) -> Result<i16, String> { Ok(i16::from_be_bytes(self.take(2)?.try_into().unwrap())) }
    fn u16(&mut self) -> Result<u16, String> { Ok(u16::from_be_bytes(self.take(2)?.try_into().unwrap())) }
    fn i32(&mut self) -> Result<i32, String> { Ok(i32::from_be_bytes(self.take(4)?.try_into().unwrap())) }
    fn i64(&mut self) -> Result<i64, String> { Ok(i64::from_be_bytes(self.take(8)?.try_into().unwrap())) }
    fn raw_string(&mut self) -> Result<Vec<u8>, String> {
        let len = self.u16()? as usize;
        Ok(self.take(len)?.to_vec())
    }
    fn name(&mut self) -> Result<String, String> { Ok(String::from_utf8_lossy(&self.raw_string()?).into_owned()) }

    fn payload(&mut self, tag: u8, depth: u32) -> Result<Nbt, String> {
        if depth > 64 {
            return Err("servers.dat is nested too deeply".into());
        }
        Ok(match tag {
            1 => Nbt::Byte(self.u8()? as i8),
            2 => Nbt::Short(self.i16()?),
            3 => Nbt::Int(self.i32()?),
            4 => Nbt::Long(self.i64()?),
            5 => Nbt::Float(f32::from_bits(self.i32()? as u32)),
            6 => Nbt::Double(f64::from_bits(self.i64()? as u64)),
            7 => {
                let len = self.i32()?.max(0) as usize;
                Nbt::ByteArray(self.take(len)?.iter().map(|b| *b as i8).collect())
            }
            8 => Nbt::Str(self.raw_string()?),
            9 => {
                let inner = self.u8()?;
                let len = self.i32()?.max(0) as usize;
                let mut items = Vec::new();
                for _ in 0..len {
                    items.push(self.payload(inner, depth + 1)?);
                }
                Nbt::List(inner, items)
            }
            10 => {
                let mut fields = Vec::new();
                loop {
                    let child = self.u8()?;
                    if child == 0 {
                        break;
                    }
                    let name = self.name()?;
                    fields.push((name, self.payload(child, depth + 1)?));
                }
                Nbt::Compound(fields)
            }
            11 => {
                let len = self.i32()?.max(0) as usize;
                let mut values = Vec::new();
                for _ in 0..len { values.push(self.i32()?); }
                Nbt::IntArray(values)
            }
            12 => {
                let len = self.i32()?.max(0) as usize;
                let mut values = Vec::new();
                for _ in 0..len { values.push(self.i64()?); }
                Nbt::LongArray(values)
            }
            other => return Err(format!("Unknown NBT tag {other}")),
        })
    }
}

fn tag_id(value: &Nbt) -> u8 {
    match value {
        Nbt::Byte(_) => 1,
        Nbt::Short(_) => 2,
        Nbt::Int(_) => 3,
        Nbt::Long(_) => 4,
        Nbt::Float(_) => 5,
        Nbt::Double(_) => 6,
        Nbt::ByteArray(_) => 7,
        Nbt::Str(_) => 8,
        Nbt::List(..) => 9,
        Nbt::Compound(_) => 10,
        Nbt::IntArray(_) => 11,
        Nbt::LongArray(_) => 12,
    }
}

fn write_raw_string(out: &mut Vec<u8>, bytes: &[u8]) {
    out.extend_from_slice(&(bytes.len().min(u16::MAX as usize) as u16).to_be_bytes());
    out.extend_from_slice(&bytes[..bytes.len().min(u16::MAX as usize)]);
}

fn write_payload(out: &mut Vec<u8>, value: &Nbt) {
    match value {
        Nbt::Byte(v) => out.push(*v as u8),
        Nbt::Short(v) => out.extend_from_slice(&v.to_be_bytes()),
        Nbt::Int(v) => out.extend_from_slice(&v.to_be_bytes()),
        Nbt::Long(v) => out.extend_from_slice(&v.to_be_bytes()),
        Nbt::Float(v) => out.extend_from_slice(&v.to_bits().to_be_bytes()),
        Nbt::Double(v) => out.extend_from_slice(&v.to_bits().to_be_bytes()),
        Nbt::ByteArray(v) => {
            out.extend_from_slice(&(v.len() as i32).to_be_bytes());
            out.extend(v.iter().map(|b| *b as u8));
        }
        Nbt::Str(bytes) => write_raw_string(out, bytes),
        Nbt::List(inner, items) => {
            out.push(*inner);
            out.extend_from_slice(&(items.len() as i32).to_be_bytes());
            for item in items {
                write_payload(out, item);
            }
        }
        Nbt::Compound(fields) => {
            for (name, child) in fields {
                out.push(tag_id(child));
                write_raw_string(out, name.as_bytes());
                write_payload(out, child);
            }
            out.push(0);
        }
        Nbt::IntArray(v) => {
            out.extend_from_slice(&(v.len() as i32).to_be_bytes());
            for item in v { out.extend_from_slice(&item.to_be_bytes()); }
        }
        Nbt::LongArray(v) => {
            out.extend_from_slice(&(v.len() as i32).to_be_bytes());
            for item in v { out.extend_from_slice(&item.to_be_bytes()); }
        }
    }
}

/// Java "modified UTF-8": NUL as C0 80 and supplementary characters as two
/// 3-byte surrogates. Needed so names with emoji stay readable in-game.
fn encode_mutf8(text: &str) -> Vec<u8> {
    let mut out = Vec::new();
    for unit in text.encode_utf16() {
        match unit {
            0 => out.extend_from_slice(&[0xC0, 0x80]),
            1..=0x7F => out.push(unit as u8),
            0x80..=0x7FF => out.extend_from_slice(&[0xC0 | (unit >> 6) as u8, 0x80 | (unit & 0x3F) as u8]),
            _ => out.extend_from_slice(&[0xE0 | (unit >> 12) as u8, 0x80 | ((unit >> 6) & 0x3F) as u8, 0x80 | (unit & 0x3F) as u8]),
        }
    }
    out
}

fn decode_mutf8(bytes: &[u8]) -> String {
    let mut units: Vec<u16> = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b & 0x80 == 0 {
            units.push(b as u16);
            i += 1;
        } else if b & 0xE0 == 0xC0 && i + 1 < bytes.len() {
            units.push((((b & 0x1F) as u16) << 6) | (bytes[i + 1] & 0x3F) as u16);
            i += 2;
        } else if b & 0xF0 == 0xE0 && i + 2 < bytes.len() {
            units.push((((b & 0x0F) as u16) << 12) | (((bytes[i + 1] & 0x3F) as u16) << 6) | (bytes[i + 2] & 0x3F) as u16);
            i += 3;
        } else {
            units.push(0xFFFD);
            i += 1;
        }
    }
    String::from_utf16_lossy(&units)
}

fn parse_root(data: &[u8]) -> Result<Vec<(String, Nbt)>, String> {
    let mut reader = Reader { data, pos: 0 };
    if reader.u8()? != 10 {
        return Err("servers.dat has an unexpected format".into());
    }
    let _root_name = reader.name()?;
    match reader.payload(10, 0)? {
        Nbt::Compound(fields) => Ok(fields),
        _ => Err("servers.dat has an unexpected format".into()),
    }
}

fn write_root(fields: &[(String, Nbt)]) -> Vec<u8> {
    let mut out = vec![10u8];
    write_raw_string(&mut out, b"");
    write_payload(&mut out, &Nbt::Compound(fields.to_vec()));
    out
}

// ── commands: servers.dat ─────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerEntry {
    pub name: String,
    pub ip: String,
    /// data: URL of the server icon stored by Minecraft, if any.
    #[serde(default)]
    pub icon: Option<String>,
    /// Position in the file this entry was read from; None for a new server.
    #[serde(default)]
    pub source_index: Option<usize>,
}

fn servers_file(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    Ok(instance_path(app, name)?.join("servers.dat"))
}

fn field<'a>(fields: &'a [(String, Nbt)], key: &str) -> Option<&'a Nbt> {
    fields.iter().find(|(name, _)| name == key).map(|(_, value)| value)
}

fn str_field(fields: &[(String, Nbt)], key: &str) -> Option<String> {
    match field(fields, key) {
        Some(Nbt::Str(bytes)) => Some(decode_mutf8(bytes)),
        _ => None,
    }
}

fn read_servers(path: &PathBuf) -> Result<(Vec<(String, Nbt)>, Vec<Vec<(String, Nbt)>>), String> {
    let Ok(data) = fs::read(path) else { return Ok((Vec::new(), Vec::new())) };
    if data.is_empty() {
        return Ok((Vec::new(), Vec::new()));
    }
    let root = parse_root(&data)?;
    let servers = match field(&root, "servers") {
        Some(Nbt::List(_, items)) => items
            .iter()
            .filter_map(|item| match item { Nbt::Compound(fields) => Some(fields.clone()), _ => None })
            .collect(),
        _ => Vec::new(),
    };
    Ok((root, servers))
}

#[tauri::command]
pub async fn list_instance_servers(app: AppHandle, name: String) -> Result<Vec<ServerEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (_, servers) = read_servers(&servers_file(&app, &name)?)?;
        Ok(servers
            .iter()
            .enumerate()
            .map(|(index, fields)| ServerEntry {
                name: str_field(fields, "name").unwrap_or_default(),
                ip: str_field(fields, "ip").unwrap_or_default(),
                icon: str_field(fields, "icon").filter(|v| !v.is_empty()).map(|v| format!("data:image/png;base64,{v}")),
                source_index: Some(index),
            })
            .collect())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Writes the whole ordered list back. Entries that came from the file keep
/// every field we don't edit (icon, texture settings, ...); a copy of the old
/// file is kept as servers.dat_old, like Minecraft does.
#[tauri::command]
pub async fn save_instance_servers(app: AppHandle, name: String, servers: Vec<ServerEntry>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = servers_file(&app, &name)?;
        let (mut root, originals) = read_servers(&path)?;
        let mut compounds: Vec<Nbt> = Vec::new();
        for entry in &servers {
            let mut fields = entry.source_index.and_then(|i| originals.get(i).cloned()).unwrap_or_default();
            let set = |fields: &mut Vec<(String, Nbt)>, key: &str, value: Nbt| {
                if let Some(slot) = fields.iter_mut().find(|(k, _)| k == key) { slot.1 = value; } else { fields.push((key.to_string(), value)); }
            };
            set(&mut fields, "name", Nbt::Str(encode_mutf8(entry.name.trim())));
            set(&mut fields, "ip", Nbt::Str(encode_mutf8(entry.ip.trim())));
            compounds.push(Nbt::Compound(fields));
        }
        let list = Nbt::List(10, compounds);
        if let Some(slot) = root.iter_mut().find(|(k, _)| k == "servers") { slot.1 = list; } else { root.push(("servers".to_string(), list)); }
        if path.exists() {
            let _ = fs::copy(&path, path.with_file_name("servers.dat_old"));
        }
        fs::write(&path, write_root(&root)).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

// ── commands: server list ping ────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerStatus {
    online: bool,
    players: i32,
    max_players: i32,
    version: String,
    motd: String,
    latency_ms: u64,
    error: Option<String>,
}

fn write_varint(out: &mut Vec<u8>, value: i32) {
    let mut v = value as u32;
    loop {
        if v & !0x7F == 0 {
            out.push(v as u8);
            return;
        }
        out.push(((v & 0x7F) | 0x80) as u8);
        v >>= 7;
    }
}

fn read_varint(stream: &mut TcpStream) -> Result<i32, String> {
    let mut result: u32 = 0;
    for shift in 0..5 {
        let mut byte = [0u8; 1];
        stream.read_exact(&mut byte).map_err(|e| e.to_string())?;
        result |= ((byte[0] & 0x7F) as u32) << (7 * shift);
        if byte[0] & 0x80 == 0 {
            return Ok(result as i32);
        }
    }
    Err("Invalid VarInt".into())
}

fn flatten_motd(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::String(text) => text.clone(),
        serde_json::Value::Object(map) => {
            let mut text = map.get("text").and_then(|t| t.as_str()).unwrap_or("").to_string();
            if let Some(extra) = map.get("extra").and_then(|e| e.as_array()) {
                for part in extra { text.push_str(&flatten_motd(part)); }
            }
            text
        }
        serde_json::Value::Array(items) => items.iter().map(flatten_motd).collect(),
        _ => String::new(),
    }
}

fn strip_formatting(text: &str) -> String {
    let mut out = String::new();
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c == '§' { chars.next(); } else { out.push(c); }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn ping_blocking(address: &str) -> ServerStatus {
    let offline = |error: String| ServerStatus { online: false, players: 0, max_players: 0, version: String::new(), motd: String::new(), latency_ms: 0, error: Some(error) };
    let address = address.trim();
    if address.is_empty() {
        return offline("No address".into());
    }
    let (host, port) = match address.rsplit_once(':') {
        Some((h, p)) if p.parse::<u16>().is_ok() && !h.contains(':') => (h.to_string(), p.parse::<u16>().unwrap()),
        _ => (address.to_string(), 25565),
    };
    let Some(socket) = (host.as_str(), port).to_socket_addrs().ok().and_then(|mut found| found.next()) else {
        return offline("Could not resolve the address".into());
    };
    let started = Instant::now();
    let Ok(mut stream) = TcpStream::connect_timeout(&socket, Duration::from_secs(3)) else {
        return offline("Offline".into());
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(4)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));

    let mut handshake = Vec::new();
    write_varint(&mut handshake, 0); // packet id
    write_varint(&mut handshake, -1); // protocol version: "unknown"
    write_varint(&mut handshake, host.len() as i32);
    handshake.extend_from_slice(host.as_bytes());
    handshake.extend_from_slice(&port.to_be_bytes());
    write_varint(&mut handshake, 1); // next state: status
    let mut packet = Vec::new();
    write_varint(&mut packet, handshake.len() as i32);
    packet.extend_from_slice(&handshake);
    packet.extend_from_slice(&[1, 0]); // status request
    if stream.write_all(&packet).is_err() {
        return offline("Connection failed".into());
    }

    let result = (|| -> Result<ServerStatus, String> {
        let _length = read_varint(&mut stream)?;
        let id = read_varint(&mut stream)?;
        if id != 0 {
            return Err("Unexpected response".into());
        }
        let json_len = read_varint(&mut stream)?.clamp(0, 1 << 20) as usize;
        let mut buffer = vec![0u8; json_len];
        stream.read_exact(&mut buffer).map_err(|e| e.to_string())?;
        let json: serde_json::Value = serde_json::from_slice(&buffer).map_err(|e| e.to_string())?;
        Ok(ServerStatus {
            online: true,
            players: json["players"]["online"].as_i64().unwrap_or(0) as i32,
            max_players: json["players"]["max"].as_i64().unwrap_or(0) as i32,
            version: json["version"]["name"].as_str().unwrap_or("").to_string(),
            motd: strip_formatting(&flatten_motd(&json["description"])),
            latency_ms: started.elapsed().as_millis() as u64,
            error: None,
        })
    })();
    result.unwrap_or_else(offline)
}

#[tauri::command]
pub async fn ping_server(address: String) -> Result<ServerStatus, String> {
    tauri::async_runtime::spawn_blocking(move || ping_blocking(&address))
        .await
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn servers_dat_round_trips_and_keeps_unknown_fields() {
        let server = Nbt::Compound(vec![
            ("name".into(), Nbt::Str(encode_mutf8("Моя гра 😀"))),
            ("ip".into(), Nbt::Str(encode_mutf8("play.example.com:25566"))),
            ("hidden".into(), Nbt::Byte(1)),
            ("acceptTextures".into(), Nbt::Byte(1)),
        ]);
        let root = vec![("servers".to_string(), Nbt::List(10, vec![server]))];
        let bytes = write_root(&root);
        let parsed = parse_root(&bytes).expect("parse");
        assert_eq!(write_root(&parsed), bytes, "round trip must be byte-identical");
        match field(&parsed, "servers") {
            Some(Nbt::List(_, items)) => match &items[0] {
                Nbt::Compound(fields) => {
                    assert_eq!(str_field(fields, "name").unwrap(), "Моя гра 😀");
                    assert_eq!(str_field(fields, "ip").unwrap(), "play.example.com:25566");
                }
                _ => panic!("not a compound"),
            },
            _ => panic!("no servers list"),
        }
    }

    #[test]
    fn varint_encoding() {
        let mut out = Vec::new();
        write_varint(&mut out, 25565);
        assert_eq!(out, vec![0xDD, 0xC7, 0x01]);
        let mut out = Vec::new();
        write_varint(&mut out, -1);
        assert_eq!(out, vec![0xFF, 0xFF, 0xFF, 0xFF, 0x0F]);
    }
}
