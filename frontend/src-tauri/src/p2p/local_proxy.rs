//! Mobile-side local loopback HTTP/WebSocket proxy forwarding over `iroh` QUIC streams.

use std::sync::Arc;

use iroh::endpoint::Connection;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt, BufWriter},
    net::{TcpListener, TcpStream},
    sync::RwLock,
    task::JoinHandle,
};

use super::{
    http_codec::{
        cors_preflight_response, extract_request_target, json_error_response,
        json_error_response_with_cors, read_http_body, read_http_head, ParsedHttpHead,
        MAX_JSON_REWRITE_BYTES,
    },
    http_rewrite::{
        rewrite_mobile_payload_text, rewrite_mobile_payload_urls_only,
        serialize_sanitized_response_head, serialize_ws_handshake_response,
    },
    local_proxy_auth::{
        build_outbound_request_head, classify_local_request, IssuedPluginTokenRegistry,
        LocalAuthKind,
    },
    protocol::ERR_PEER_OFFLINE,
    ws_frame::{proxy_server_ws_with_rewrite, ChainReader},
    STREAM_TAG_HTTP, STREAM_TAG_WS,
};

#[derive(Clone)]
pub struct RemoteTarget {
    pub conn: Connection,
    pub pc_bridge_port: u16,
    pub pc_ws_port: u16,
}

pub struct LocalProxy {
    pub port: u16,
    pub token: String,
    #[allow(dead_code)]
    target: Arc<RwLock<Option<RemoteTarget>>>,
    #[allow(dead_code)]
    plugin_tokens: Arc<RwLock<IssuedPluginTokenRegistry>>,
    task: JoinHandle<()>,
}

impl LocalProxy {
    pub async fn start(initial_target: RemoteTarget) -> Result<Self, String> {
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .await
            .map_err(|err| format!("failed to bind mobile loopback proxy: {err}"))?;
        let port = listener
            .local_addr()
            .map_err(|err| format!("failed to read local proxy address: {err}"))?
            .port();
        let token = generate_hex_token()?;
        let target = Arc::new(RwLock::new(Some(initial_target)));
        let plugin_tokens = Arc::new(RwLock::new(IssuedPluginTokenRegistry::default()));

        let target_ref = Arc::clone(&target);
        let tokens_ref = Arc::clone(&plugin_tokens);
        let token_ref = token.clone();
        let task = tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                let tgt = Arc::clone(&target_ref);
                let toks = Arc::clone(&tokens_ref);
                let tok = token_ref.clone();
                tokio::spawn(async move {
                    handle_local_client(stream, port, tok, tgt, toks).await;
                });
            }
        });

        Ok(Self {
            port,
            token,
            target,
            plugin_tokens,
            task,
        })
    }

    pub fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    #[allow(dead_code)]
    pub async fn set_target(&self, next: Option<RemoteTarget>) {
        let mut guard = self.target.write().await;
        *guard = next;
    }

    pub fn stop(self) {
        self.task.abort();
    }
}

fn generate_hex_token() -> Result<String, String> {
    let mut raw = [0u8; 32];
    getrandom::fill(&mut raw).map_err(|err| format!("failed to generate proxy token: {err}"))?;
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(64);
    for b in raw {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    Ok(out)
}

async fn handle_local_client(
    stream: TcpStream,
    local_port: u16,
    local_token: String,
    target_lock: Arc<RwLock<Option<RemoteTarget>>>,
    plugin_tokens: Arc<RwLock<IssuedPluginTokenRegistry>>,
) {
    let (mut tcp_read, mut tcp_write) = stream.into_split();
    let Ok(Some((req_head, req_leftover))) = read_http_head(&mut tcp_read).await else {
        return;
    };
    let Some((method, target, version)) = extract_request_target(&req_head.first_line) else {
        let _ = tcp_write
            .write_all(&json_error_response(
                400,
                "Bad Request",
                "invalid_http_request",
                "Invalid request",
            ))
            .await;
        return;
    };
    let cors_origin = req_head.header("origin").unwrap_or("*").to_string();

    if method.eq_ignore_ascii_case("OPTIONS") {
        let preflight = cors_preflight_response(&cors_origin);
        let _ = tcp_write.write_all(&preflight).await;
        return;
    }

    let auth_kind = {
        let registry = plugin_tokens.read().await;
        classify_local_request(
            &req_head,
            method,
            target,
            local_port,
            &local_token,
            &registry,
        )
    };
    let Some(auth) = auth_kind else {
        let resp = json_error_response_with_cors(
            401,
            "Unauthorized",
            "unauthorized",
            "Invalid local bridge token",
            &cors_origin,
        );
        let _ = tcp_write.write_all(&resp).await;
        return;
    };

    let maybe_target = target_lock.read().await.clone();
    let Some(remote) = maybe_target else {
        let resp = json_error_response_with_cors(
            503,
            "Service Unavailable",
            ERR_PEER_OFFLINE,
            "PC peer is offline",
            &cors_origin,
        );
        let _ = tcp_write.write_all(&resp).await;
        return;
    };

    if req_head.is_websocket_upgrade() {
        if !matches!(auth, LocalAuthKind::Master) {
            let resp = json_error_response_with_cors(
                401,
                "Unauthorized",
                "unauthorized",
                "Invalid local bridge token",
                &cors_origin,
            );
            let _ = tcp_write.write_all(&resp).await;
            return;
        }
        proxy_local_ws(
            tcp_read,
            tcp_write,
            &req_head,
            method,
            target,
            version,
            req_leftover,
            local_port,
            local_token,
            remote,
        )
        .await;
    } else {
        proxy_local_http(
            tcp_read,
            tcp_write,
            &req_head,
            method,
            target,
            version,
            req_leftover,
            local_port,
            local_token,
            cors_origin,
            remote,
            auth,
            plugin_tokens,
        )
        .await;
    }
}

#[allow(clippy::too_many_arguments)]
async fn proxy_local_http(
    mut tcp_read: tokio::net::tcp::OwnedReadHalf,
    mut tcp_write: tokio::net::tcp::OwnedWriteHalf,
    req_head: &ParsedHttpHead,
    method: &str,
    target: &str,
    version: &str,
    req_leftover: Vec<u8>,
    local_port: u16,
    local_token: String,
    cors_origin: String,
    remote: RemoteTarget,
    auth: LocalAuthKind,
    plugin_tokens: Arc<RwLock<IssuedPluginTokenRegistry>>,
) {
    let Ok((mut quic_send, mut quic_recv)) = remote.conn.open_bi().await else {
        let resp = json_error_response_with_cors(
            503,
            "Service Unavailable",
            ERR_PEER_OFFLINE,
            "PC peer connection lost",
            &cors_origin,
        );
        let _ = tcp_write.write_all(&resp).await;
        return;
    };

    if quic_send.write_all(&[STREAM_TAG_HTTP]).await.is_err() {
        return;
    }

    let sanitized_req_head =
        build_outbound_request_head(req_head, method, target, version, false, &auth);
    if quic_send.write_all(&sanitized_req_head).await.is_err() {
        return;
    }

    let is_head = method.eq_ignore_ascii_case("HEAD");
    if let Some(content_len) = req_head.content_length() {
        let take_from_leftover = req_leftover.len().min(content_len);
        if take_from_leftover > 0
            && quic_send
                .write_all(&req_leftover[..take_from_leftover])
                .await
                .is_err()
        {
            return;
        }
        let remaining = content_len.saturating_sub(take_from_leftover) as u64;
        if remaining > 0 {
            let mut limited = (&mut tcp_read).take(remaining);
            if tokio::io::copy(&mut limited, &mut quic_send).await.is_err() {
                return;
            }
        }
    } else if req_head.is_chunked() {
        if let Ok(decoded_body) =
            read_http_body(&mut tcp_read, req_head, req_leftover, 64 * 1024 * 1024).await
        {
            if !decoded_body.is_empty() {
                let frame = format!("{:X}\r\n", decoded_body.len());
                let _ = quic_send.write_all(frame.as_bytes()).await;
                let _ = quic_send.write_all(&decoded_body).await;
                let _ = quic_send.write_all(b"\r\n").await;
            }
            let _ = quic_send.write_all(b"0\r\n\r\n").await;
        }
    } else if !req_leftover.is_empty() {
        let _ = quic_send.write_all(&req_leftover).await;
    }
    let _ = quic_send.finish();

    let Ok(Some((resp_head, resp_leftover))) = read_http_head(&mut quic_recv).await else {
        let resp = json_error_response_with_cors(
            503,
            "Service Unavailable",
            ERR_PEER_OFFLINE,
            "PC peer closed HTTP stream",
            &cors_origin,
        );
        let _ = tcp_write.write_all(&resp).await;
        return;
    };

    if resp_head.is_json_content() && !is_head {
        match read_http_body(
            &mut quic_recv,
            &resp_head,
            resp_leftover,
            MAX_JSON_REWRITE_BYTES,
        )
        .await
        {
            Ok(body_bytes) => {
                let text = String::from_utf8_lossy(&body_bytes);
                let rewritten = if matches!(auth, LocalAuthKind::Master) {
                    plugin_tokens.write().await.record_from_text(&text);
                    rewrite_mobile_payload_text(
                        &text,
                        remote.pc_bridge_port,
                        remote.pc_ws_port,
                        local_port,
                        &local_token,
                    )
                } else {
                    rewrite_mobile_payload_urls_only(
                        &text,
                        remote.pc_bridge_port,
                        remote.pc_ws_port,
                        local_port,
                    )
                }
                .into_bytes();
                let header = serialize_sanitized_response_head(
                    &resp_head,
                    Some(rewritten.len()),
                    Some(&cors_origin),
                );
                let _ = tcp_write.write_all(&header).await;
                let _ = tcp_write.write_all(&rewritten).await;
            }
            Err(_) => {
                let resp = json_error_response_with_cors(
                    502,
                    "Bad Gateway",
                    ERR_PEER_OFFLINE,
                    "Failed reading response payload",
                    &cors_origin,
                );
                let _ = tcp_write.write_all(&resp).await;
            }
        }
    } else {
        let header = serialize_sanitized_response_head(&resp_head, None, Some(&cors_origin));
        if tcp_write.write_all(&header).await.is_ok()
            && (resp_leftover.is_empty() || tcp_write.write_all(&resp_leftover).await.is_ok())
        {
            let _ = tokio::io::copy(&mut quic_recv, &mut tcp_write).await;
        }
    }
    let _ = tcp_write.shutdown().await;
}

#[allow(clippy::too_many_arguments)]
async fn proxy_local_ws(
    mut tcp_read: tokio::net::tcp::OwnedReadHalf,
    mut tcp_write: tokio::net::tcp::OwnedWriteHalf,
    req_head: &ParsedHttpHead,
    method: &str,
    target: &str,
    version: &str,
    req_leftover: Vec<u8>,
    local_port: u16,
    local_token: String,
    remote: RemoteTarget,
) {
    let Ok((mut quic_send, mut quic_recv)) = remote.conn.open_bi().await else {
        let _ = tcp_write
            .write_all(&json_error_response(
                503,
                "Service Unavailable",
                ERR_PEER_OFFLINE,
                "Peer offline",
            ))
            .await;
        return;
    };

    if quic_send.write_all(&[STREAM_TAG_WS]).await.is_err() {
        return;
    }

    let upgrade_req = build_outbound_request_head(
        req_head,
        method,
        target,
        version,
        true,
        &LocalAuthKind::Master,
    );
    if quic_send.write_all(&upgrade_req).await.is_err()
        || (!req_leftover.is_empty() && quic_send.write_all(&req_leftover).await.is_err())
    {
        return;
    }

    let c2s = async {
        let _ = tokio::io::copy(&mut tcp_read, &mut quic_send).await;
        let _ = quic_send.finish();
    };

    let s2c = async {
        let mut quic_reader = ChainReader::new(Vec::new(), &mut quic_recv);
        if let Ok(Some((resp_head, resp_leftover))) = read_http_head(&mut quic_reader).await {
            let head_bytes = serialize_ws_handshake_response(&resp_head);
            if tcp_write.write_all(&head_bytes).await.is_ok() {
                let mut buffered_write = BufWriter::new(&mut tcp_write);
                let pc_b = remote.pc_bridge_port;
                let pc_w = remote.pc_ws_port;
                let l_tok = local_token.clone();
                let _ = proxy_server_ws_with_rewrite(
                    &mut quic_reader,
                    &mut buffered_write,
                    resp_leftover,
                    move |txt| rewrite_mobile_payload_text(txt, pc_b, pc_w, local_port, &l_tok),
                )
                .await;
                let _ = buffered_write.flush().await;
            }
        }
        let _ = tcp_write.shutdown().await;
    };

    tokio::join!(c2s, s2c);
}
