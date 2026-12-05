//! Low-level HTTP/1.1 head parsing, body framing, and JSON error/CORS responses.

use tokio::io::{AsyncRead, AsyncReadExt};

pub const MAX_HTTP_HEAD_BYTES: usize = 64 * 1024;
pub const MAX_JSON_REWRITE_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct ParsedHttpHead {
    pub first_line: String,
    pub headers: Vec<(String, String)>,
}

impl ParsedHttpHead {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }

    pub fn is_json_content(&self) -> bool {
        self.header("content-type")
            .map(|v| v.to_ascii_lowercase().contains("application/json"))
            .unwrap_or(false)
    }

    pub fn content_length(&self) -> Option<usize> {
        self.header("content-length")
            .and_then(|v| v.trim().parse::<usize>().ok())
    }

    pub fn is_chunked(&self) -> bool {
        self.header("transfer-encoding")
            .map(|v| v.to_ascii_lowercase().contains("chunked"))
            .unwrap_or(false)
    }

    pub fn is_websocket_upgrade(&self) -> bool {
        self.header("upgrade")
            .map(|v| v.trim().eq_ignore_ascii_case("websocket"))
            .unwrap_or(false)
    }
}

pub fn extract_request_target(first_line: &str) -> Option<(&str, &str, &str)> {
    let mut parts = first_line.split_whitespace();
    let method = parts.next()?;
    let target = parts.next()?;
    let version = parts.next().unwrap_or("HTTP/1.1");
    Some((method, target, version))
}

pub fn find_double_crlf(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

/// Reads an HTTP head ending with `\r\n\r\n`, returning `(ParsedHttpHead, leftover_body_bytes)`.
pub async fn read_http_head<R: AsyncRead + Unpin>(
    reader: &mut R,
) -> std::io::Result<Option<(ParsedHttpHead, Vec<u8>)>> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 2048];
    let split_idx = loop {
        if let Some(pos) = find_double_crlf(&buf) {
            break pos;
        }
        if buf.len() >= MAX_HTTP_HEAD_BYTES {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "HTTP header exceeds 64 KiB",
            ));
        }
        let n = reader.read(&mut chunk).await?;
        if n == 0 {
            if buf.is_empty() {
                return Ok(None);
            }
            return Err(std::io::Error::new(
                std::io::ErrorKind::UnexpectedEof,
                "truncated HTTP header",
            ));
        }
        buf.extend_from_slice(&chunk[..n]);
    };

    let head_raw = &buf[..split_idx];
    let leftover = buf[split_idx + 4..].to_vec();
    let head_str = std::str::from_utf8(head_raw).map_err(|_| {
        std::io::Error::new(std::io::ErrorKind::InvalidData, "non-UTF-8 HTTP header")
    })?;
    let mut lines = head_str.split("\r\n");
    let first_line = lines
        .next()
        .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidData, "missing start line"))?
        .to_string();

    let mut headers = Vec::new();
    for line in lines {
        if line.is_empty() {
            continue;
        }
        if let Some((name, val)) = line.split_once(':') {
            headers.push((name.trim().to_string(), val.trim().to_string()));
        }
    }

    Ok(Some((
        ParsedHttpHead {
            first_line,
            headers,
        },
        leftover,
    )))
}

/// Reads an entire HTTP body (either `Content-Length`, `Transfer-Encoding: chunked`, or EOF).
pub async fn read_http_body<R: AsyncRead + Unpin>(
    reader: &mut R,
    head: &ParsedHttpHead,
    leftover: Vec<u8>,
    max_bytes: usize,
) -> std::io::Result<Vec<u8>> {
    if head.is_chunked() {
        return read_chunked_body(reader, leftover, max_bytes).await;
    }
    if let Some(expected) = head.content_length() {
        if expected > max_bytes {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "HTTP body exceeds maximum cap",
            ));
        }
        let mut body = leftover;
        if body.len() > expected {
            body.truncate(expected);
            return Ok(body);
        }
        body.reserve(expected.saturating_sub(body.len()));
        let mut buf = [0u8; 8192];
        while body.len() < expected {
            let need = (expected - body.len()).min(buf.len());
            let n = reader.read(&mut buf[..need]).await?;
            if n == 0 {
                break;
            }
            body.extend_from_slice(&buf[..n]);
        }
        return Ok(body);
    }

    let mut body = leftover;
    let mut buf = [0u8; 8192];
    while body.len() < max_bytes {
        let n = reader.read(&mut buf).await?;
        if n == 0 {
            break;
        }
        let take = n.min(max_bytes - body.len());
        body.extend_from_slice(&buf[..take]);
    }
    Ok(body)
}

async fn read_chunked_body<R: AsyncRead + Unpin>(
    reader: &mut R,
    mut raw: Vec<u8>,
    max_bytes: usize,
) -> std::io::Result<Vec<u8>> {
    let mut out = Vec::new();
    let mut tmp = [0u8; 4096];
    let mut cursor = 0usize;

    loop {
        while !raw[cursor..].windows(2).any(|w| w == b"\r\n") {
            let n = reader.read(&mut tmp).await?;
            if n == 0 {
                return Ok(out);
            }
            raw.extend_from_slice(&tmp[..n]);
        }
        let rel_crlf = raw[cursor..].windows(2).position(|w| w == b"\r\n").unwrap();
        let size_str = std::str::from_utf8(&raw[cursor..cursor + rel_crlf]).unwrap_or("0");
        let hex_part = size_str.split(';').next().unwrap_or("0").trim();
        let chunk_len = usize::from_str_radix(hex_part, 16).map_err(|_| {
            std::io::Error::new(std::io::ErrorKind::InvalidData, "invalid chunked size")
        })?;
        cursor += rel_crlf + 2;
        if chunk_len == 0 {
            break;
        }
        if out.len().saturating_add(chunk_len) > max_bytes {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "chunked body exceeds maximum cap",
            ));
        }
        while raw.len() - cursor < chunk_len + 2 {
            let n = reader.read(&mut tmp).await?;
            if n == 0 {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::UnexpectedEof,
                    "truncated chunk payload",
                ));
            }
            raw.extend_from_slice(&tmp[..n]);
        }
        out.extend_from_slice(&raw[cursor..cursor + chunk_len]);
        cursor += chunk_len + 2;
    }

    Ok(out)
}

pub fn json_error_response(status: u16, reason: &str, error_code: &str, msg: &str) -> Vec<u8> {
    let body = serde_json::json!({
        "error": msg,
        "errorCode": error_code,
    })
    .to_string();
    format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    )
    .into_bytes()
}

pub fn cors_preflight_response(origin: &str) -> Vec<u8> {
    let allow = if origin.trim().is_empty() {
        "*"
    } else {
        origin.trim()
    };
    let mut extra = String::new();
    if allow != "*" {
        extra.push_str("Access-Control-Allow-Credentials: true\r\nVary: Origin\r\n");
    }
    format!(
        "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: {allow}\r\n{extra}Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type, Range, X-Task-Id, X-Shinsekai-Bridge-Token, Authorization\r\nAccess-Control-Max-Age: 600\r\nConnection: close\r\n\r\n"
    )
    .into_bytes()
}

pub fn json_error_response_with_cors(
    status: u16,
    reason: &str,
    error_code: &str,
    msg: &str,
    origin: &str,
) -> Vec<u8> {
    let allow = if origin.trim().is_empty() {
        "*"
    } else {
        origin.trim()
    };
    let mut extra = String::new();
    if allow != "*" {
        extra.push_str("Access-Control-Allow-Credentials: true\r\nVary: Origin\r\n");
    }
    let body = serde_json::json!({
        "error": msg,
        "errorCode": error_code,
    })
    .to_string();
    format!(
        "HTTP/1.1 {status} {reason}\r\nAccess-Control-Allow-Origin: {allow}\r\n{extra}Access-Control-Allow-Headers: Content-Type, Range, X-Task-Id, X-Shinsekai-Bridge-Token, Authorization\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    )
    .into_bytes()
}
