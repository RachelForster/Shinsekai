//! Minimal RFC 6455 WebSocket frame stream rewriter for server->client text frames.

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

const MAX_WS_TEXT_MESSAGE_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct WsFrame {
    pub fin: bool,
    pub rsv: u8,
    pub opcode: u8,
    pub masked: bool,
    pub mask_key: [u8; 4],
    pub payload: Vec<u8>,
}

pub async fn read_ws_frame<R: AsyncRead + Unpin>(
    reader: &mut R,
    initial_buf: &mut Vec<u8>,
) -> std::io::Result<Option<WsFrame>> {
    let mut header = [0u8; 2];
    if !read_exact_buffered(reader, initial_buf, &mut header).await? {
        return Ok(None);
    }
    let fin = (header[0] & 0x80) != 0;
    let rsv = header[0] & 0x70;
    let opcode = header[0] & 0x0f;
    let masked = (header[1] & 0x80) != 0;
    let len7 = header[1] & 0x7f;

    let payload_len: usize = match len7 {
        0..=125 => usize::from(len7),
        126 => {
            let mut ext = [0u8; 2];
            if !read_exact_buffered(reader, initial_buf, &mut ext).await? {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::UnexpectedEof,
                    "truncated 16-bit WS frame length",
                ));
            }
            usize::from(u16::from_be_bytes(ext))
        }
        _ => {
            let mut ext = [0u8; 8];
            if !read_exact_buffered(reader, initial_buf, &mut ext).await? {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::UnexpectedEof,
                    "truncated 64-bit WS frame length",
                ));
            }
            let len64 = u64::from_be_bytes(ext);
            if len64 > (MAX_WS_TEXT_MESSAGE_BYTES as u64) * 4 {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "WS frame exceeds safety cap",
                ));
            }
            len64 as usize
        }
    };

    let mut mask_key = [0u8; 4];
    if masked && !read_exact_buffered(reader, initial_buf, &mut mask_key).await? {
        return Err(std::io::Error::new(
            std::io::ErrorKind::UnexpectedEof,
            "truncated WS mask key",
        ));
    }

    let mut payload = vec![0u8; payload_len];
    if payload_len > 0 && !read_exact_buffered(reader, initial_buf, &mut payload).await? {
        return Err(std::io::Error::new(
            std::io::ErrorKind::UnexpectedEof,
            "truncated WS payload",
        ));
    }
    if masked {
        for (idx, byte) in payload.iter_mut().enumerate() {
            *byte ^= mask_key[idx % 4];
        }
    }

    Ok(Some(WsFrame {
        fin,
        rsv,
        opcode,
        masked,
        mask_key,
        payload,
    }))
}

pub async fn write_ws_frame<W: AsyncWrite + Unpin>(
    writer: &mut W,
    frame: &WsFrame,
) -> std::io::Result<()> {
    let mut head = Vec::with_capacity(14);
    let b0 = (if frame.fin { 0x80 } else { 0 }) | (frame.rsv & 0x70) | (frame.opcode & 0x0f);
    head.push(b0);

    let len = frame.payload.len();
    let mask_bit = if frame.masked { 0x80 } else { 0 };
    if len <= 125 {
        head.push(mask_bit | (len as u8));
    } else if len <= u16::MAX as usize {
        head.push(mask_bit | 126);
        head.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        head.push(mask_bit | 127);
        head.extend_from_slice(&(len as u64).to_be_bytes());
    }

    writer.write_all(&head).await?;
    if frame.masked {
        writer.write_all(&frame.mask_key).await?;
        let mut masked_payload = frame.payload.clone();
        for (idx, byte) in masked_payload.iter_mut().enumerate() {
            *byte ^= frame.mask_key[idx % 4];
        }
        writer.write_all(&masked_payload).await?;
    } else {
        writer.write_all(&frame.payload).await?;
    }
    writer.flush().await
}

/// Reads server->client WebSocket frames from `reader`, applies `transform` to UTF-8 text messages
/// (including fragmented text messages), and writes all frames to `writer`.
pub async fn proxy_server_ws_with_rewrite<R, W, F>(
    reader: &mut R,
    writer: &mut W,
    mut initial_buf: Vec<u8>,
    transform: F,
) -> std::io::Result<()>
where
    R: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
    F: Fn(&str) -> String + Send,
{
    let mut text_fragments: Option<Vec<u8>> = None;

    while let Some(mut frame) = read_ws_frame(reader, &mut initial_buf).await? {
        // Control frames (0x8..=0xF) may appear mid-fragment; forward untouched.
        if frame.opcode >= 0x8 {
            let is_close = frame.opcode == 0x8;
            write_ws_frame(writer, &frame).await?;
            if is_close {
                break;
            }
            continue;
        }

        if frame.opcode == 0x1 {
            if frame.fin {
                if let Ok(text) = std::str::from_utf8(&frame.payload) {
                    frame.payload = transform(text).into_bytes();
                }
                write_ws_frame(writer, &frame).await?;
            } else {
                let mut acc = Vec::with_capacity(frame.payload.len());
                acc.extend_from_slice(&frame.payload);
                text_fragments = Some(acc);
            }
            continue;
        }

        if frame.opcode == 0x0 {
            if let Some(mut acc) = text_fragments.take() {
                if acc.len().saturating_add(frame.payload.len()) <= MAX_WS_TEXT_MESSAGE_BYTES {
                    acc.extend_from_slice(&frame.payload);
                    if frame.fin {
                        let rewritten = match std::str::from_utf8(&acc) {
                            Ok(text) => transform(text).into_bytes(),
                            Err(_) => acc,
                        };
                        let out = WsFrame {
                            fin: true,
                            rsv: 0,
                            opcode: 0x1,
                            masked: false,
                            mask_key: [0u8; 4],
                            payload: rewritten,
                        };
                        write_ws_frame(writer, &out).await?;
                    } else {
                        text_fragments = Some(acc);
                    }
                } else {
                    // Exceeded buffer cap; flush accumulated raw prefix as unrewritten start + fragment.
                    let start = WsFrame {
                        fin: false,
                        rsv: 0,
                        opcode: 0x1,
                        masked: false,
                        mask_key: [0u8; 4],
                        payload: acc,
                    };
                    write_ws_frame(writer, &start).await?;
                    write_ws_frame(writer, &frame).await?;
                }
                continue;
            }
        }

        write_ws_frame(writer, &frame).await?;
    }

    Ok(())
}

async fn read_exact_buffered<R: AsyncRead + Unpin>(
    reader: &mut R,
    buf: &mut Vec<u8>,
    out: &mut [u8],
) -> std::io::Result<bool> {
    let needed = out.len();
    if needed == 0 {
        return Ok(true);
    }
    let mut chunk = [0u8; 4096];
    while buf.len() < needed {
        let n = reader.read(&mut chunk).await?;
        if n == 0 {
            return if buf.is_empty() {
                Ok(false)
            } else {
                Err(std::io::Error::new(
                    std::io::ErrorKind::UnexpectedEof,
                    "unexpected EOF inside WS frame",
                ))
            };
        }
        buf.extend_from_slice(&chunk[..n]);
    }
    out.copy_from_slice(&buf[..needed]);
    buf.drain(..needed);
    Ok(true)
}

/// Prepends an already-buffered byte prefix ahead of an async reader.
pub struct ChainReader<R> {
    prefix: Vec<u8>,
    offset: usize,
    inner: R,
}

impl<R> ChainReader<R> {
    pub fn new(prefix: Vec<u8>, inner: R) -> Self {
        Self {
            prefix,
            offset: 0,
            inner,
        }
    }
}

impl<R: AsyncRead + Unpin> AsyncRead for ChainReader<R> {
    fn poll_read(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
        buf: &mut tokio::io::ReadBuf<'_>,
    ) -> std::task::Poll<std::io::Result<()>> {
        if self.offset < self.prefix.len() {
            let avail = &self.prefix[self.offset..];
            let n = avail.len().min(buf.remaining());
            buf.put_slice(&avail[..n]);
            self.offset += n;
            return std::task::Poll::Ready(Ok(()));
        }
        std::pin::Pin::new(&mut self.inner).poll_read(cx, buf)
    }
}
