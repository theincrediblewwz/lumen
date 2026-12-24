use super::err;
use serde::{Deserialize, Serialize};
use std::net::{Ipv4Addr, TcpListener};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    Lan,
    Tailscale,
}

impl Channel {
    pub(super) fn accepts(self, ip: Ipv4Addr) -> bool {
        let [a, b, ..] = ip.octets();
        match self {
            Self::Lan => ip.is_private(),
            Self::Tailscale => a == 100 && (64..=127).contains(&b),
        }
    }
    fn matches(self, ip: Ipv4Addr, name: &str, point_to_point: bool) -> bool {
        let tunnel = name.starts_with("utun") || name.starts_with("tailscale");
        self.accepts(ip)
            && match self {
                Self::Lan => !point_to_point && !tunnel,
                Self::Tailscale => tunnel && (point_to_point || name.starts_with("tailscale")),
            }
    }
    fn unavailable(self) -> String {
        match self {
            Self::Lan => "未找到可用的本机局域网地址，请检查 Wi-Fi 或网线。",
            Self::Tailscale => {
                "未检测到已连接的 Tailscale 隧道。请连接后重试，或手动切换到局域网。"
            }
        }
        .into()
    }
}

// An address alone cannot distinguish a carrier NAT from a local VPN.
// Enumerate active interfaces, never listen on all interfaces or fall back
// to a different transport. The one-use QR credential is still required.
#[cfg(unix)]
fn interfaces(mode: Channel) -> Result<Vec<(Ipv4Addr, u32)>, String> {
    use std::ffi::CStr;
    struct Addresses(*mut libc::ifaddrs);
    impl Drop for Addresses {
        fn drop(&mut self) {
            unsafe { libc::freeifaddrs(self.0) };
        }
    }
    let mut head = std::ptr::null_mut();
    // SAFETY: getifaddrs owns a linked list until the guard drops. Check each
    // address family before reading its sockaddr_in and copy out only values.
    unsafe {
        if libc::getifaddrs(&mut head) != 0 {
            return Err(err(std::io::Error::last_os_error()));
        }
        let list = Addresses(head);
        let mut cursor = list.0;
        let mut found = Vec::new();
        while !cursor.is_null() {
            let item = &*cursor;
            cursor = item.ifa_next;
            let flags = item.ifa_flags as i32;
            if flags & libc::IFF_UP == 0
                || flags & libc::IFF_LOOPBACK != 0
                || item.ifa_addr.is_null()
                || item.ifa_name.is_null()
                || (*item.ifa_addr).sa_family as i32 != libc::AF_INET
            {
                continue;
            }
            let ip = Ipv4Addr::from(
                (*(item.ifa_addr as *const libc::sockaddr_in))
                    .sin_addr
                    .s_addr
                    .to_ne_bytes(),
            );
            let name = CStr::from_ptr(item.ifa_name).to_string_lossy();
            if mode.matches(ip, &name, flags & libc::IFF_POINTOPOINT != 0) {
                let index = libc::if_nametoindex(item.ifa_name);
                if index != 0 {
                    found.push((ip, index))
                }
            }
        }
        Ok(found)
    }
}
#[cfg(not(unix))]
fn interfaces(mode: Channel) -> Result<Vec<(Ipv4Addr, u32)>, String> {
    if mode != Channel::Lan {
        return Err(mode.unavailable());
    }
    let sock = std::net::UdpSocket::bind("0.0.0.0:0").map_err(err)?;
    sock.connect("192.168.1.1:80").map_err(err)?;
    match sock.local_addr().map_err(err)?.ip() {
        std::net::IpAddr::V4(ip) if mode.accepts(ip) => Ok(vec![(ip, 0)]),
        _ => Err(mode.unavailable()),
    }
}
pub(super) fn listen(
    mode: Channel,
    requested: Option<Ipv4Addr>,
) -> Result<(TcpListener, Ipv4Addr), String> {
    listen_on(mode, requested, 0)
}
pub(super) fn address(mode: Channel) -> Result<Ipv4Addr, String> {
    interfaces(mode)?
        .first()
        .map(|item| item.0)
        .ok_or_else(|| mode.unavailable())
}
pub(super) fn listen_on(
    mode: Channel,
    requested: Option<Ipv4Addr>,
    port: u16,
) -> Result<(TcpListener, Ipv4Addr), String> {
    let available = interfaces(mode)?;
    let (ip, _index) = available
        .into_iter()
        .find(|(ip, _)| requested.is_none_or(|addr| addr == *ip))
        .ok_or_else(|| {
            if requested.is_some() {
                "该地址不属于所选网络的本机接口，请重新选择。".to_owned()
            } else {
                mode.unavailable()
            }
        })?;
    let listener = TcpListener::bind((ip, port)).map_err(err)?;
    #[cfg(target_os = "macos")]
    if mode == Channel::Tailscale {
        use std::os::fd::AsRawFd;
        // SAFETY: the descriptor remains owned by listener and the index is
        // a live u32 for the duration of this synchronous socket option.
        let ok = unsafe {
            libc::setsockopt(
                listener.as_raw_fd(),
                libc::IPPROTO_IP,
                libc::IP_BOUND_IF,
                (&_index as *const u32).cast(),
                std::mem::size_of::<u32>() as libc::socklen_t,
            )
        };
        if ok != 0 {
            return Err(err(std::io::Error::last_os_error()));
        }
    }
    listener.set_nonblocking(true).map_err(err)?;
    Ok((listener, ip))
}
#[cfg(test)]
mod tests {
    use super::Channel::*;
    #[test]
    fn local_routes_are_disjoint() {
        for address in ["100.64.0.1", "100.127.255.254"] {
            let ip = address.parse().unwrap();
            assert!(Tailscale.matches(ip, "utun4", true));
            assert!(!Tailscale.matches(ip, "en0", false));
            assert!(!Lan.accepts(ip));
        }
        for address in ["100.63.255.254", "100.128.0.1", "127.0.0.1", "203.0.113.2"] {
            let ip = address.parse().unwrap();
            assert!(!Tailscale.accepts(ip) && !Lan.accepts(ip));
        }
        for address in ["10.5.2.1", "172.16.0.1", "192.168.2.2"] {
            let ip = address.parse().unwrap();
            assert!(Lan.matches(ip, "en0", false));
            assert!(!Lan.matches(ip, "utun1", true));
            assert!(!Tailscale.accepts(ip));
        }
    }
}
