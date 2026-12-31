package main

import (
	"runtime"
	"time"
	"unsafe"

	"github.com/lxn/win"
	"golang.org/x/sys/windows"
)

const (
	appName       = "Lumen 快传"
	trayMessage   = win.WM_APP + 1
	completed     = win.WM_APP + 2
	connectButton = 100
	pollTimer     = 1
	interval      = 4000
)

type result struct {
	generation        int
	check             string
	paired            session
	manual, confirmed bool
	delivery          delivery
	err               error
}

// All UI, session changes and clipboard writes run on the owning thread.
// A pause or disconnect invalidates an already in-flight request.
type receiver struct {
	hwnd, field, button, label, address win.HWND
	icon                                win.HICON
	taskbar                             uint32
	state                               session
	done                                chan result
	busy, dirty                         bool
	generation, failures                int
	version                             int64
	lastPoll                            time.Time
	status                              string
}

func (a *receiver) schedule(ms int) {
	win.KillTimer(a.hwnd, pollTimer)
	if ms > 0 && a.state.Seed != "" && !a.state.Paused {
		win.SetTimer(a.hwnd, pollTimer, uint32(ms), 0)
	}
}

func (a *receiver) poll(manual bool) {
	if a.busy || a.state.Seed == "" || a.state.Paused && !manual {
		return
	}
	win.KillTimer(a.hwnd, pollTimer)
	a.busy = true
	state, version, generation := a.state, a.version, a.generation
	consecutive := a.failures == 0 && time.Since(a.lastPoll) < 10*time.Second
	go func() {
		d, err := state.receive(version, consecutive, manual)
		// A slow receipt endpoint must not block delivery of new messages.
		ack := err == nil && d.text == "" && len(state.Receipts) > 0 && state.confirm() == nil
		a.done <- result{generation: generation, manual: manual, delivery: d, confirmed: ack, err: err}
		win.PostMessage(a.hwnd, completed, 0, 0)
	}()
}

func fieldText(field win.HWND) string {
	if field == 0 {
		return ""
	}
	var buf [512]uint16
	win.SendMessage(field, win.WM_GETTEXT, uintptr(len(buf)), uintptr(unsafe.Pointer(&buf[0])))
	return windows.UTF16ToString(buf[:])
}

func (a *receiver) connect() {
	if a.busy || a.state.Seed != "" {
		return
	}
	site, code, err := invitation(fieldText(a.field), fieldText(a.address))
	if err != nil {
		a.hint(err.Error())
		return
	}
	if defaultSite == "" && win.MessageBox(a.hwnd, wide("确认连接自己的收件箱？\n"+site), wide(appName), win.MB_YESNO|win.MB_DEFBUTTON2) != win.IDYES {
		return
	}
	a.busy = true
	win.EnableWindow(a.button, false)
	win.EnableWindow(a.field, false)
	if a.address != 0 {
		win.EnableWindow(a.address, false)
	}
	a.hint("正在连接…")
	generation := a.generation
	go func() {
		s, err := link(site, code, func(check string) {
			a.done <- result{generation: generation, check: check}
			win.PostMessage(a.hwnd, completed, 0, 0)
		})
		a.done <- result{generation: generation, paired: s, err: err}
		win.PostMessage(a.hwnd, completed, 0, 0)
	}()
}

func (a *receiver) finish(r result) {
	if r.check != "" {
		a.setText(a.field, "核对数字    "+r.check)
		a.hint("请在生成连接码的设备上核对并确认")
		return
	}
	a.busy = false
	if r.generation != a.generation {
		a.schedule(10)
		return
	}
	if a.state.Seed == "" {
		win.EnableWindow(a.button, true)
		win.EnableWindow(a.field, true)
		if a.address != 0 {
			win.EnableWindow(a.address, true)
		}
		a.setText(a.field, "")
		if r.err != nil {
			a.hint(r.err.Error())
			return
		}
		if save(r.paired) != nil {
			a.hint("无法保存连接，请检查本机账户后生成新码")
			return
		}
		a.state = r.paired
		a.setText(a.field, "")
		win.ShowWindow(a.hwnd, win.SW_HIDE)
		a.setStatus("正在检查收件箱", false)
		a.schedule(10)
		return
	}
	d := r.delivery
	wasNew := a.state.Cursor < 0
	old := a.state.Cursor
	if r.confirmed {
		a.state.Receipts = nil
		a.dirty = true
	}
	if r.err == nil {
		r.err = a.state.apply(d, func(text string) bool { return putClipboard(a.hwnd, text) })
	}
	if r.err != nil {
		if r.err == errBusy {
			a.setStatus("剪贴板暂时被占用，将重试", r.manual)
			a.schedule(750)
			return
		}
		a.failures = min(a.failures+1, 5)
		a.setStatus(r.err.Error()+"，将重试", r.manual || a.failures == 1 && (r.err != errNetwork || wasNew))
		a.schedule(min(60000, 1000<<a.failures))
		return
	}
	a.version = d.version
	a.lastPoll = time.Now()
	onlineAgain := a.failures > 0
	a.failures = 0
	if a.dirty || old != d.cursor || d.text != "" {
		a.dirty = save(a.state) != nil
		if a.dirty {
			a.setStatus("本机保存失败，请检查磁盘空间", a.status != "本机保存失败，请检查磁盘空间")
			a.schedule(interval)
			return
		}
	}
	switch {
	case d.text != "":
		a.setStatus("已复制 · "+time.Now().Format("15:04:05")+"   Ctrl + V 粘贴", true)
	case r.manual:
		a.setStatus("暂无快传", true)
	case wasNew:
		a.setStatus("已连接 · 新快传将自动复制到剪贴板", true)
	case d.skipped > 0:
		a.setStatus("有多批离线快传，请在网页选择复制", true)
	case onlineAgain || a.status == "正在连接":
		a.setStatus("已连接 · 等待新快传", false)
	}
	a.schedule(interval)
}

func (a *receiver) toggle() {
	s := a.state
	s.Paused = !s.Paused
	// Never auto-copy a batch that arrived while paused.
	if !s.Paused {
		s.Cursor = -1
	}
	if save(s) != nil {
		a.setStatus("未能保存设置", true)
		return
	}
	a.generation++
	a.state = s
	a.version = -1
	a.failures = 0
	if s.Paused {
		a.setStatus("已暂停自动复制", false)
	} else {
		a.setStatus("正在连接", false)
	}
	a.schedule(10)
}

func (a *receiver) disconnect() {
	if win.MessageBox(a.hwnd, wide("断开这台电脑并清除本机连接？\n不会删除云端内容或原白板。"), wide(appName), win.MB_YESNO|win.MB_DEFBUTTON2) != win.IDYES {
		return
	}
	if save(session{}) != nil {
		a.setStatus("无法清除本机连接", true)
		return
	}
	a.generation++
	a.state = session{}
	a.version = -1
	a.dirty = false
	a.schedule(0)
	a.showPairing()
}

func wide(v string) *uint16 { return windows.StringToUTF16Ptr(v) }
func (a *receiver) setText(hwnd win.HWND, text string) {
	p := wide(text)
	win.SendMessage(hwnd, win.WM_SETTEXT, 0, uintptr(unsafe.Pointer(p)))
	runtime.KeepAlive(p)
}

func (a *receiver) hint(text string) { a.setText(a.label, text) }

func (a *receiver) tray(action uint32, notice bool) bool {
	data := win.NOTIFYICONDATA{HWnd: a.hwnd, UID: 1, UFlags: win.NIF_MESSAGE | win.NIF_ICON | win.NIF_TIP, UCallbackMessage: trayMessage, HIcon: a.icon}
	data.CbSize = uint32(unsafe.Sizeof(data))
	copy(data.SzTip[:], windows.StringToUTF16(appName+" · "+a.status))
	if notice {
		data.UFlags |= win.NIF_INFO
		data.DwInfoFlags = win.NIIF_NOSOUND | win.NIIF_RESPECT_QUIET_TIME
		copy(data.SzInfoTitle[:], windows.StringToUTF16(appName))
		copy(data.SzInfo[:], windows.StringToUTF16(a.status))
	}
	return win.Shell_NotifyIcon(action, &data)
}

func (a *receiver) setStatus(text string, notice bool) {
	if a.state.Paused && text != "已暂停自动复制" {
		text = "已暂停 · " + text
	}
	if !notice && a.status == text {
		return
	}
	a.status = text
	a.tray(win.NIM_MODIFY, notice)
}

func (a *receiver) menu() {
	if a.state.Seed == "" {
		a.showPairing()
		return
	}
	m := win.CreatePopupMenu()
	defer win.DestroyMenu(m)
	add := func(id uint32, text string, disabled bool) {
		item := win.MENUITEMINFO{WID: id, FMask: win.MIIM_ID | win.MIIM_STRING | win.MIIM_STATE, DwTypeData: wide(text)}
		item.CbSize = uint32(unsafe.Sizeof(item))
		if disabled {
			item.FState = win.MFS_DISABLED
		}
		win.InsertMenuItem(m, 0xffffffff, true, &item)
	}
	add(0, a.status, true)
	toggle := "暂停自动复制"
	if a.state.Paused {
		toggle = "恢复自动复制"
	}
	add(1, toggle, false)
	add(2, "复制最新一批", a.busy)
	add(3, "打开网页收件箱", false)
	add(4, "断开本机…", false)
	add(5, "退出快传", false)
	var p win.POINT
	win.GetCursorPos(&p)
	win.SetForegroundWindow(a.hwnd)
	id := win.TrackPopupMenu(m, win.TPM_RIGHTBUTTON|win.TPM_RETURNCMD, p.X, p.Y, 0, a.hwnd, nil)
	win.PostMessage(a.hwnd, win.WM_NULL, 0, 0)
	switch id {
	case 1:
		a.toggle()
	case 2:
		a.poll(true)
	case 3:
		url := a.state.Site
		if url == previousSite && validSite(defaultSite) {
			url = defaultSite
		}
		win.ShellExecute(a.hwnd, wide("open"), wide(url), nil, nil, win.SW_SHOWNORMAL)
	case 4:
		a.disconnect()
	case 5:
		win.DestroyWindow(a.hwnd)
	}
}

func (a *receiver) showPairing() {
	a.setStatus("等待连接", false)
	label := "输入 6 位数字，或直接粘贴完整连接链接"
	if defaultSite != "" {
		label = "输入 6 位数字，或粘贴连接链接"
	}
	a.hint(label)
	win.ShowWindow(a.hwnd, win.SW_SHOWNORMAL)
	win.SetForegroundWindow(a.hwnd)
	if a.address != 0 && fieldText(a.address) == "" {
		win.SetFocus(a.address)
	} else {
		win.SetFocus(a.field)
	}
}

func (a *receiver) procedure(h win.HWND, msg uint32, w, l uintptr) uintptr {
	switch msg {
	case win.WM_CLOSE:
		win.DestroyWindow(h)
	case win.WM_DESTROY:
		a.tray(win.NIM_DELETE, false)
		win.PostQuitMessage(0)
	case win.WM_COMMAND:
		if w == connectButton && win.HWND(l) == a.button {
			a.connect()
		}
	case win.WM_TIMER:
		if w == pollTimer {
			a.poll(false)
		}
	case completed:
		select {
		case r := <-a.done:
			a.finish(r)
		default:
		}
	case trayMessage:
		if l == win.WM_RBUTTONUP || l == win.WM_LBUTTONUP {
			a.menu()
		}
	default:
		if a.taskbar != 0 && msg == a.taskbar {
			a.tray(win.NIM_ADD, false)
			return 0
		}
		return win.DefWindowProc(h, msg, w, l)
	}
	return 0
}

func main() {
	runtime.LockOSThread()
	lock, err := windows.CreateMutex(nil, false, wide("Local\\Lumen-Text-Relay-v1"))
	if err != nil {
		if err != windows.ERROR_ALREADY_EXISTS {
			win.MessageBox(0, wide("无法启动快传，请检查当前账户权限。"), wide(appName), win.MB_ICONERROR)
			return
		}
		if lock != 0 {
			windows.CloseHandle(lock)
		}
		win.MessageBox(0, wide("请在任务栏右下角找到 Lumen 快传。已有接收器运行时无需重复打开。"), wide(appName), win.MB_ICONINFORMATION)
		return
	}
	defer windows.CloseHandle(lock)
	a := &receiver{version: -1, done: make(chan result, 1), status: "正在连接"}
	a.state, err = load()
	if err != nil {
		if win.MessageBox(0, wide("无法读取本机连接。是否清除这份本机凭据并重新配对？"), wide(appName), win.MB_YESNO|win.MB_DEFBUTTON2) != win.IDYES {
			return
		}
		if save(session{}) != nil {
			win.MessageBox(0, wide("无法清除本机凭据。"), wide(appName), win.MB_ICONERROR)
			return
		}
	}
	inst := win.GetModuleHandle(nil)
	a.taskbar = win.RegisterWindowMessage(wide("TaskbarCreated"))
	controls := win.INITCOMMONCONTROLSEX{DwICC: win.ICC_STANDARD_CLASSES}
	controls.DwSize = uint32(unsafe.Sizeof(controls))
	win.InitCommonControlsEx(&controls)
	// rsrc assigns resource 1 to the manifest and 2 to the icon group.
	a.icon = win.LoadIcon(inst, win.MAKEINTRESOURCE(2))
	if a.icon == 0 {
		a.icon = win.LoadIcon(0, win.MAKEINTRESOURCE(win.IDI_APPLICATION))
	}
	wc := win.WNDCLASSEX{LpfnWndProc: windows.NewCallback(a.procedure), HInstance: inst, HIcon: a.icon, HCursor: win.LoadCursor(0, win.MAKEINTRESOURCE(win.IDC_ARROW)), HbrBackground: win.COLOR_BTNFACE + 1, LpszClassName: wide("LumenReceiveWindow")}
	wc.CbSize = uint32(unsafe.Sizeof(wc))
	if win.RegisterClassEx(&wc) == 0 {
		win.MessageBox(0, wide("无法启动快传窗口"), wide(appName), win.MB_ICONERROR)
		return
	}
	const width = 458
	var extra int32
	if defaultSite == "" {
		extra = 68
	}
	height := int32(298) + extra
	a.hwnd = win.CreateWindowEx(0, wc.LpszClassName, wide(appName), win.WS_CAPTION|win.WS_SYSMENU, (win.GetSystemMetrics(win.SM_CXSCREEN)-width)/2, (win.GetSystemMetrics(win.SM_CYSCREEN)-height)/2, width, height, 0, 0, inst, nil)
	if a.hwnd == 0 || !a.tray(win.NIM_ADD, false) {
		win.MessageBox(0, wide("无法启动托盘接收器，请稍后重试。"), wide(appName), win.MB_ICONERROR)
		return
	}
	lf := win.LOGFONT{LfHeight: -16, LfCharSet: win.DEFAULT_CHARSET}
	copy(lf.LfFaceName[:], windows.StringToUTF16("Microsoft YaHei UI"))
	font := win.CreateFontIndirect(&lf)
	defer win.DeleteObject(win.HGDIOBJ(font))
	child := func(class, text string, id win.HMENU, y, h int32, style uint32) win.HWND {
		var ex uint32
		if class == "EDIT" {
			ex = win.WS_EX_CLIENTEDGE
		}
		c := win.CreateWindowEx(ex, wide(class), wide(text), win.WS_CHILD|win.WS_VISIBLE|style, 24, y, 394, h, a.hwnd, id, inst, nil)
		win.SendMessage(c, win.WM_SETFONT, uintptr(font), 1)
		return c
	}
	if defaultSite == "" {
		child("STATIC", "收件箱网址（使用完整连接链接时可留空）", 0, 16, 26, 0)
		a.address = child("EDIT", "", 0, 44, 31, win.WS_TABSTOP|win.ES_AUTOHSCROLL)
		win.SendMessage(a.address, win.EM_SETLIMITTEXT, 250, 0)
		win.SendMessage(a.address, win.EM_SETMARGINS, 3, 8|8<<16)
	}
	child("STATIC", "在已连接的 Lumen 打开「连接设备 → 生成连接码」", 0, 20+extra, 28, 0)
	a.field = child("EDIT", "", 0, 57+extra, 32, win.WS_TABSTOP|win.ES_AUTOHSCROLL)
	win.SendMessage(a.field, win.EM_SETLIMITTEXT, 500, 0)
	win.SendMessage(a.field, win.EM_SETMARGINS, 3, 8|8<<16)
	a.label = child("STATIC", "", 0, 97+extra, 26, 0)
	child("STATIC", "新快传会替换剪贴板，不读取原内容。连接后可关闭网页，右键托盘图标可暂停或退出。", 0, 134+extra, 52, 0)
	a.button = child("BUTTON", "连接并自动复制", connectButton, 196+extra, 39, win.WS_TABSTOP|win.BS_DEFPUSHBUTTON)
	if a.button == 0 || a.field == 0 || a.label == 0 {
		win.MessageBox(0, wide("无法创建连接窗口"), wide(appName), win.MB_ICONERROR)
		win.DestroyWindow(a.hwnd)
		return
	}
	switch {
	case a.state.Seed == "":
		a.showPairing()
	case a.state.Paused:
		a.setStatus("已暂停自动复制", false)
	default:
		a.schedule(10)
	}
	var msg win.MSG
	for win.GetMessage(&msg, 0, 0, 0) > 0 {
		if a.state.Seed == "" {
			if msg.Message == win.WM_KEYDOWN && msg.WParam == win.VK_RETURN {
				a.connect()
				continue
			}
			if msg.Message == win.WM_KEYDOWN && msg.WParam == win.VK_ESCAPE {
				win.DestroyWindow(a.hwnd)
				continue
			}
			if win.IsDialogMessage(a.hwnd, &msg) {
				continue
			}
		}
		win.TranslateMessage(&msg)
		win.DispatchMessage(&msg)
	}
}
