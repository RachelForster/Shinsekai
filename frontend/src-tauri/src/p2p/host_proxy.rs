//! Host-side HTTP (`0x02`) and WebSocket (`0x03`) stream forwarding to local Python bridge.

use std::{net::SocketAddr, time::Duration};

use iroh::endpoint::{RecvStream, SendStream};
use tokio::{
    io::{AsyncWriteExt, BufWriter},
    net::TcpStream,
    time::timeout,
};

use super::{
    http_codec::{json_error_response, read_http_body, read_http_head, MAX_JSON_REWRITE_BYTES},
    http_rewrite::{
        replace_token_with_sentinel, rewrite_pc_inbound_http, rewrite_pc_inbound_ws_upgrade,
        serialize_sanitized_response_head, serialize_ws_handshake_response, PcInboundHttpResult,
    },
    protocol::ERR_BRIDGE_UNAVAILABLE,
    ws_frame::{proxy_server_ws_with_rewrite, ChainReader},
};

const BRIDGE_CONNECT_TIMEOUT: Duration = Duration::from_secs(2);

pub async fn handle_http_proxy_stream(
    mut send: SendStream,
    recv: RecvStream,
    leftover_after_tag: Vec<u8>,
    bridge_port: u16,
    ws_port: u16,
    bridge_token: String,
) {
    let _ = ws_port;
    let mut chained_recv = ChainReader::new(leftover_after_tag, recv);
    let Ok(Some((req_head, req_leftover))) = read_http_head(&mut chained_recv).await else {
        let resp = json_error_response(
            400,
            "Bad Request",
            "invalid_http_request",
            "Malformed HTTP request",
        );
        let _ = send.write_all(&resp).await;
        let _ = send.finish();
        return;
    };

    let (rewritten_head, is_head_method) =
        match rewrite_pc_inbound_http(&req_head, bridge_port, &bridge_token) {
            PcInboundHttpResult::Forward {
                head_bytes,
                is_head_method,
            } => (head_bytes, is_head_method),
            PcInboundHttpResult::BlockedRemoteRoute => {
                let resp = json_error_response(
                    403,
                    "Forbidden",
                    "remote_desktop_only",
                    "Remote access configuration and device management are desktop-only",
                );
                let _ = send.write_all(&resp).await;
                let _ = send.finish();
                return;
            }
            PcInboundHttpResult::BadRequest(msg) => {
                let resp = json_error_response(400, "Bad Request", "invalid_http_request", &msg);
                let _ = send.write_all(&resp).await;
                let _ = send.finish();
                return;
            }
        };

    let addr: SocketAddr = ([127, 0, 0, 1], bridge_port).into();
    let Ok(Ok(stream)) = timeout(BRIDGE_CONNECT_TIMEOUT, TcpStream::connect(addr)).await else {
        let resp = json_error_response(
            503,
            "Service Unavailable",
            ERR_BRIDGE_UNAVAILABLE,
            "Local Shinsekai desktop bridge is unavailable",
        );
        let _ = send.write_all(&resp).await;
        let _ = send.finish();
        return;
    };

    let (mut tcp_read, mut tcp_write) = stream.into_split();
    if tcp_write.write_all(&rewritten_head).await.is_err()
        || (!req_leftover.is_empty() && tcp_write.write_all(&req_leftover).await.is_err())
    {
        let resp = json_error_response(
            503,
            "Service Unavailable",
            ERR_BRIDGE_UNAVAILABLE,
            "Failed to forward request to local bridge",
        );
        let _ = send.write_all(&resp).await;
        let _ = send.finish();
        return;
    }

    // Pump remaining request body from QUIC into local bridge TCP socket.
    let copy_req = tokio::spawn(async move {
        let _ = tokio::io::copy(&mut chained_recv, &mut tcp_write).await;
        let _ = tcp_write.shutdown().await;
    });

    let Ok(Some((resp_head, resp_leftover))) = read_http_head(&mut tcp_read).await else {
        let resp = json_error_response(
            502,
            "Bad Gateway",
            ERR_BRIDGE_UNAVAILABLE,
            "Local bridge closed connection without response",
        );
        let _ = send.write_all(&resp).await;
        let _ = send.finish();
        let _ = copy_req.await;
        return;
    };

    if resp_head.is_json_content() && !is_head_method {
        match read_http_body(
            &mut tcp_read,
            &resp_head,
            resp_leftover,
            MAX_JSON_REWRITE_BYTES,
        )
        .await
        {
            Ok(body_bytes) => {
                let text = String::from_utf8_lossy(&body_bytes);
                let sanitized = replace_token_with_sentinel(&text, &bridge_token).into_bytes();
                let header_bytes =
                    serialize_sanitized_response_head(&resp_head, Some(sanitized.len()), None);
                let _ = send.write_all(&header_bytes).await;
                let _ = send.write_all(&sanitized).await;
            }
            Err(_) => {
                let resp = json_error_response(
                    502,
                    "Bad Gateway",
                    ERR_BRIDGE_UNAVAILABLE,
                    "Failed reading JSON response from bridge",
                );
                let _ = send.write_all(&resp).await;
            }
        }
    } else {
        let header_bytes = serialize_sanitized_response_head(&resp_head, None, None);
        if send.write_all(&header_bytes).await.is_ok()
            && (resp_leftover.is_empty() || send.write_all(&resp_leftover).await.is_ok())
        {
            let _ = tokio::io::copy(&mut tcp_read, &mut send).await;
        }
    }

    let _ = send.finish();
    let _ = copy_req.await;
}

pub async fn handle_ws_proxy_stream(
    mut send: SendStream,
    mut recv: RecvStream,
    leftover_after_tag: Vec<u8>,
    bridge_port: u16,
    ws_port: u16,
    bridge_token: String,
) {
    let mut chained_recv = ChainReader::new(leftover_after_tag, &mut recv);
    let Ok(Some((req_head, req_leftover))) = read_http_head(&mut chained_recv).await else {
        let _ = send.finish();
        return;
    };

    let Ok(rewritten_head) =
        rewrite_pc_inbound_ws_upgrade(&req_head, bridge_port, ws_port, &bridge_token)
    else {
        let resp = json_error_response(
            403,
            "Forbidden",
            "remote_desktop_only",
            "WS upgrade blocked",
        );
        let _ = send.write_all(&resp).await;
        let _ = send.finish();
        return;
    };

    let addr: SocketAddr = ([127, 0, 0, 1], ws_port).into();
    let Ok(Ok(stream)) = timeout(BRIDGE_CONNECT_TIMEOUT, TcpStream::connect(addr)).await else {
        let resp = json_error_response(
            503,
            "Service Unavailable",
            ERR_BRIDGE_UNAVAILABLE,
            "Local WebSocket chat stream unavailable",
        );
        let _ = send.write_all(&resp).await;
        let _ = send.finish();
        return;
    };

    let (mut tcp_read, mut tcp_write) = stream.into_split();
    if tcp_write.write_all(&rewritten_head).await.is_err()
        || (!req_leftover.is_empty() && tcp_write.write_all(&req_leftover).await.is_err())
    {
        let _ = send.finish();
        return;
    }

    let c2s = async {
        let _ = tokio::io::copy(&mut chained_recv, &mut tcp_write).await;
        let _ = tcp_write.shutdown().await;
    };

    let s2c = async {
        if let Ok(Some((resp_head, resp_leftover))) = read_http_head(&mut tcp_read).await {
            let head_bytes = serialize_ws_handshake_response(&resp_head);
            if send.write_all(&head_bytes).await.is_ok() {
                let mut buffered_send = BufWriter::new(&mut send);
                let token = bridge_token.clone();
                let _ = proxy_server_ws_with_rewrite(
                    &mut tcp_read,
                    &mut buffered_send,
                    resp_leftover,
                    move |txt| replace_token_with_sentinel(txt, &token),
                )
                .await;
                let _ = buffered_send.flush().await;
            }
        }
        let _ = send.finish();
    };

    tokio::join!(c2s, s2c);
}
