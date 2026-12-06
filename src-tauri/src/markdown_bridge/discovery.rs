/// Both apps publish their HTTP listener under this service type on the local machine only.
#[derive(Clone, Default)]
pub(super) struct Discovery {
    scope: String,
}

impl Discovery {
    pub(super) fn from_env() -> Self {
        Self {
            scope: std::env::var("MARKDOWN_BRIDGE_SERVICE_SCOPE").unwrap_or_default(),
        }
    }

    pub(super) fn isolated(&self) -> bool {
        !self.scope.is_empty()
    }

    #[cfg(target_os = "macos")]
    fn name(&self, role: &str) -> Option<std::ffi::CString> {
        if self.scope.len() > 32
            || !self
                .scope
                .bytes()
                .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == b'-')
        {
            return None;
        }
        let name = if self.isolated() {
            format!("{}-{role}", self.scope)
        } else {
            role.into()
        };
        std::ffi::CString::new(name).ok()
    }

    #[cfg(target_os = "macos")]
    pub(super) async fn textcompare_port(&self) -> Option<u16> {
        let name = self.name("textcompare")?;
        tauri::async_runtime::spawn_blocking(move || macos::resolve(&name))
            .await
            .ok()
            .flatten()
    }

    pub(super) fn publish(&self, _port: u16) -> Option<Publication> {
        #[cfg(target_os = "macos")]
        {
            Some(macos::publish(self.name("lumen")?, _port))
        }
        #[cfg(not(target_os = "macos"))]
        None
    }
}

#[cfg(not(target_os = "macos"))]
pub(super) struct Publication;

#[cfg(target_os = "macos")]
pub(super) use macos::Publication;

#[cfg(target_os = "macos")]
mod macos {
    use std::{
        ffi::{c_char, c_void, CStr, CString},
        ptr,
        sync::{
            atomic::{AtomicBool, Ordering},
            Arc,
        },
    };

    const LOCAL_ONLY: u32 = u32::MAX;
    const NO_AUTO_RENAME: u32 = 8;
    const SERVICE: &CStr = c"_tc-lumen-md._tcp";
    const DOMAIN: &CStr = c"local.";
    type ServiceRef = *mut c_void;
    type RegisterReply = extern "C" fn(
        ServiceRef,
        u32,
        i32,
        *const c_char,
        *const c_char,
        *const c_char,
        *mut c_void,
    );
    type ResolveReply = extern "C" fn(
        ServiceRef,
        u32,
        u32,
        i32,
        *const c_char,
        *const c_char,
        u16,
        u16,
        *const u8,
        *mut c_void,
    );

    #[allow(non_snake_case)]
    extern "C" {
        fn DNSServiceRegister(
            service: *mut ServiceRef,
            flags: u32,
            interface: u32,
            name: *const c_char,
            service_type: *const c_char,
            domain: *const c_char,
            host: *const c_char,
            port: u16,
            txt_len: u16,
            txt: *const c_void,
            reply: RegisterReply,
            context: *mut c_void,
        ) -> i32;
        fn DNSServiceResolve(
            service: *mut ServiceRef,
            flags: u32,
            interface: u32,
            name: *const c_char,
            service_type: *const c_char,
            domain: *const c_char,
            reply: ResolveReply,
            context: *mut c_void,
        ) -> i32;
        fn DNSServiceRefSockFD(service: ServiceRef) -> i32;
        fn DNSServiceProcessResult(service: ServiceRef) -> i32;
        fn DNSServiceRefDeallocate(service: ServiceRef);
    }

    struct Service(ServiceRef);

    impl Service {
        fn poll(&self, milliseconds: i32) -> Option<bool> {
            // Valid references are owned by this thread and callbacks run during ProcessResult.
            unsafe {
                let mut fd = libc::pollfd {
                    fd: DNSServiceRefSockFD(self.0),
                    events: libc::POLLIN,
                    revents: 0,
                };
                match libc::poll(&mut fd, 1, milliseconds) {
                    0 => Some(false),
                    n if n > 0
                        && fd.revents & libc::POLLIN != 0
                        && DNSServiceProcessResult(self.0) == 0 =>
                    {
                        Some(true)
                    }
                    _ => None,
                }
            }
        }
    }

    impl Drop for Service {
        fn drop(&mut self) {
            unsafe { DNSServiceRefDeallocate(self.0) }
        }
    }

    extern "C" fn registered(
        _: ServiceRef,
        _: u32,
        error: i32,
        _: *const c_char,
        _: *const c_char,
        _: *const c_char,
        context: *mut c_void,
    ) {
        unsafe {
            *context.cast::<i32>() = error;
        }
    }

    extern "C" fn resolved(
        _: ServiceRef,
        _: u32,
        index: u32,
        error: i32,
        _: *const c_char,
        _: *const c_char,
        port: u16,
        _: u16,
        _: *const u8,
        context: *mut c_void,
    ) {
        if index == LOCAL_ONLY && error == 0 {
            unsafe {
                *context.cast::<u16>() = u16::from_be(port);
            }
        }
    }

    pub(super) fn resolve(name: &CStr) -> Option<u16> {
        let mut reference = ptr::null_mut();
        let mut port = 0u16;
        let result = unsafe {
            DNSServiceResolve(
                &mut reference,
                0,
                LOCAL_ONLY,
                name.as_ptr(),
                SERVICE.as_ptr(),
                DOMAIN.as_ptr(),
                resolved,
                (&mut port as *mut u16).cast(),
            )
        };
        if result != 0 {
            return None;
        }
        let service = Service(reference);
        service.poll(600)?;
        (port != 0).then_some(port)
    }

    pub(crate) struct Publication(Arc<AtomicBool>);

    impl Drop for Publication {
        fn drop(&mut self) {
            self.0.store(true, Ordering::Relaxed);
        }
    }

    pub(super) fn publish(name: CString, port: u16) -> Publication {
        let stopped = Arc::new(AtomicBool::new(false));
        let stop = stopped.clone();
        std::thread::spawn(move || {
            let mut reference = ptr::null_mut();
            let mut error = 0i32;
            let result = unsafe {
                DNSServiceRegister(
                    &mut reference,
                    NO_AUTO_RENAME,
                    LOCAL_ONLY,
                    name.as_ptr(),
                    SERVICE.as_ptr(),
                    DOMAIN.as_ptr(),
                    ptr::null(),
                    port.to_be(),
                    0,
                    ptr::null(),
                    registered,
                    (&mut error as *mut i32).cast(),
                )
            };
            if result != 0 {
                return;
            }
            let service = Service(reference);
            while !stop.load(Ordering::Relaxed) && error == 0 && service.poll(500).is_some() {}
        });
        Publication(stopped)
    }
}
