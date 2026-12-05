//! Peer-to-peer connectivity layer powered by `iroh` (QUIC + HTTP/WS loopback proxy).

pub mod bootstrap;
#[cfg(any(desktop, test))]
pub mod host;
#[cfg(any(desktop, test))]
pub mod host_bridge;
#[cfg(any(desktop, test))]
pub mod host_proxy;
#[cfg(any(desktop, test))]
pub mod host_session;
pub mod http_codec;
pub mod http_rewrite;
pub mod identity;
pub mod local_proxy_auth;
pub mod pairing;
pub mod protocol;
pub mod ws_frame;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_host_security;
#[cfg(test)]
mod tests_plugin_proxy;

/// QUIC ALPN protocol identifier advertised by both desktop host and mobile client.
pub const ALPN: &[u8] = b"/shinsekai/p2p/1";

/// Application-layer framing and handshake protocol version.
pub const PROTOCOL_VERSION: u32 = 1;

/// Built-in fallback relay deployed by the Shinsekai contributor team.
pub const DEFAULT_RELAY_URL: &str = "https://www.dreemurr.com.cn/shinsekai/service/";

/// Default UDP/QUIC address discovery port on the relay host.
pub const DEFAULT_RELAY_QUIC_PORT: u16 = 7842;

/// First byte on each `iroh` bidirectional stream identifying its purpose.
pub const STREAM_TAG_CONTROL: u8 = 0x01;
pub const STREAM_TAG_HTTP: u8 = 0x02;
pub const STREAM_TAG_WS: u8 = 0x03;

/// Placeholder replacing the desktop bridge token inside proxied JSON/WS payloads.
pub const P2P_TOKEN_SENTINEL: &str = "__SHINSEKAI_P2P_TOKEN__";
