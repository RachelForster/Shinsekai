use tokio::{io::AsyncWriteExt, net::TcpListener};

use super::{
    commands::{fetch_desktop_bridge_bootstrap, BridgeBootstrapResult},
    http_codec::read_http_head,
};

async fn spawn_mock_bridge(
    remote_status: &'static str,
    remote_body: &'static str,
    snapshot_body: &'static str,
) -> (u16, tokio::task::JoinHandle<()>) {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let handle = tokio::spawn(async move {
        for _ in 0..4 {
            let Ok((mut sock, _)) = listener.accept().await else {
                break;
            };
            let Ok(Some((head, _))) = read_http_head(&mut sock).await else {
                continue;
            };
            let (status, body) = if head.first_line.starts_with("GET /api/remote/config ") {
                (remote_status, remote_body)
            } else if head.first_line.starts_with("GET /api/chat/snapshot ") {
                ("200 OK", snapshot_body)
            } else {
                ("404 Not Found", r#"{"error":"not found"}"#)
            };
            let resp = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = sock.write_all(resp.as_bytes()).await;
        }
    });
    (port, handle)
}

#[tokio::test]
async fn bootstrap_prefers_explicit_ws_port_from_remote_config() {
    let (port, srv) = spawn_mock_bridge(
        "200 OK",
        r#"{"enabled":true,"deviceName":"Desk","wsPort":54999}"#,
        r#"{"wsUrl":"ws://127.0.0.1:55111/ws"}"#,
    )
    .await;
    let BridgeBootstrapResult::Ready {
        remote_cfg,
        ws_port,
    } = fetch_desktop_bridge_bootstrap(port, "tok").await.unwrap()
    else {
        panic!("expected Ready");
    };
    assert!(remote_cfg.enabled);
    assert_eq!(remote_cfg.device_name, "Desk");
    assert_eq!(ws_port, 54999);
    srv.abort();
}

#[tokio::test]
async fn bootstrap_falls_back_to_snapshot_ws_url_port() {
    let (port, srv) = spawn_mock_bridge(
        "200 OK",
        r#"{"enabled":true}"#,
        r#"{"wsUrl":"ws://127.0.0.1:55123/ws"}"#,
    )
    .await;
    let BridgeBootstrapResult::Ready { ws_port, .. } =
        fetch_desktop_bridge_bootstrap(port, "tok").await.unwrap()
    else {
        panic!("expected Ready");
    };
    assert_eq!(ws_port, 55123);
    srv.abort();
}

#[tokio::test]
async fn bootstrap_reports_unavailable_on_404_remote_config() {
    let (port, srv) = spawn_mock_bridge("404 Not Found", r#"{"error":"not found"}"#, "{}").await;
    let res = fetch_desktop_bridge_bootstrap(port, "tok").await.unwrap();
    assert!(matches!(res, BridgeBootstrapResult::RemoteRouteUnavailable));
    srv.abort();
}
